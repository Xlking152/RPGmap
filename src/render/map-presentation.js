const TIER_ORDER = Object.freeze({ overview: 0, mid: 1, detail: 2 });
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const TEXT_FLOW_NAMES = new Set(['text', 'tspan', 'textPath']);

export function zoomTierForScale(pixelsPerWorldUnit) {
  if (!Number.isFinite(pixelsPerWorldUnit) || pixelsPerWorldUnit <= 0.24) return 'overview';
  if (pixelsPerWorldUnit <= 0.52) return 'mid';
  return 'detail';
}

export function boxesOverlap(left, right, padding = 0) {
  return left.right + padding > right.left &&
    left.left - padding < right.right &&
    left.bottom + padding > right.top &&
    left.top - padding < right.bottom;
}

function shiftedBox(box, offset) {
  return {
    left: box.left + offset.x,
    right: box.right + offset.x,
    top: box.top + offset.y,
    bottom: box.bottom + offset.y,
  };
}

function overflowScore(box, viewport, padding) {
  if (!viewport) return 0;
  return Math.max(0, viewport.left + padding - box.left) +
    Math.max(0, box.right - viewport.right + padding) +
    Math.max(0, viewport.top + padding - box.top) +
    Math.max(0, box.bottom - viewport.bottom + padding);
}

function collisionScore(box, occupied, obstacles, padding) {
  const collisions = [...occupied, ...obstacles].filter(other => boxesOverlap(box, other, padding));
  return collisions.reduce((score, other) => {
    const width = Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left));
    const height = Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top));
    return score + width * height + 1;
  }, 0);
}

export function chooseLabelPlacement({
  box,
  candidates,
  occupied = [],
  obstacles = [],
  viewport,
  padding = 4,
}) {
  const evaluated = candidates.map((offset, index) => {
    const shifted = shiftedBox(box, offset);
    const overflow = overflowScore(shifted, viewport, padding);
    const collisions = collisionScore(shifted, occupied, obstacles, padding);
    return { offset, box: shifted, overflow, collisions, score: overflow * 10000 + collisions, index };
  });
  return evaluated.sort((left, right) => left.score - right.score || left.index - right.index)[0];
}

function parseCandidates(value) {
  const parsed = String(value || '')
    .split('|')
    .map(pair => pair.split(',').map(Number))
    .filter(pair => pair.length === 2 && pair.every(Number.isFinite))
    .map(([x, y]) => ({ x, y }));
  return parsed.length ? parsed : [
    { x: 0, y: 0 },
    { x: 0, y: -18 },
    { x: 18, y: 0 },
    { x: -18, y: 0 },
    { x: 0, y: 18 },
    { x: 24, y: -18 },
    { x: -24, y: -18 },
    { x: 48, y: 0 },
    { x: -48, y: 0 },
    { x: 0, y: 36 },
    { x: 0, y: -36 },
    { x: 72, y: 0 },
    { x: -72, y: 0 },
    { x: 120, y: 0 },
    { x: -120, y: 0 },
  ];
}

function tierAllows(currentTier, minimumTier, maximumTier) {
  return TIER_ORDER[currentTier] >= TIER_ORDER[minimumTier || 'overview'] &&
    TIER_ORDER[currentTier] <= TIER_ORDER[maximumTier || 'detail'];
}

function rectBox(rect) {
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
  };
}

function independentSvgLabel(node, baseSvg) {
  if (node.namespaceURI !== SVG_NAMESPACE || (node.localName !== 'text' && node.localName !== 'g')) return false;
  for (let ancestor = node.parentElement; ancestor && ancestor !== baseSvg; ancestor = ancestor.parentElement) {
    if (ancestor.namespaceURI !== SVG_NAMESPACE || TEXT_FLOW_NAMES.has(ancestor.localName)) return false;
  }
  return true;
}

export function createMapPresentation({ map, baseSvg, mapPackage }) {
  if (!map || !baseSvg || !mapPackage) throw new Error('地图呈现控制器缺少必要参数');
  let frame = null, measuredZoom, vacant;
  const labelNodes = [...baseSvg.querySelectorAll('[data-map-label]')];
  labelNodes.forEach(node => {
    node.dataset.labelBaseTransform = node.getAttribute('transform') || '';
  });
  const fonts = baseSvg.ownerDocument?.fonts;
  const forget = () => { vacant = null; };
  fonts?.addEventListener?.('loading', forget);

  function resetLabel(node) {
    node.classList.remove('map-label-hidden', 'map-label-collided');
    const baseTransform = node.dataset.labelBaseTransform;
    if (baseTransform) node.setAttribute('transform', baseTransform);
    else node.removeAttribute('transform');
  }

  function refresh() {
    frame = null;
    // In Leaflet's simple CRS a pan does not change the zoom tier. With
    // no labels there are no viewport collisions to recompute either.
    const zoom = !labelNodes.length ? map.getZoom?.() : undefined;
    if (Number.isFinite(zoom) && zoom === measuredZoom) return;
    const svgRect = baseSvg.getBoundingClientRect();
    if (!svgRect.width || !svgRect.height) return;
    // A pure translation cannot place any label while even its nearest
    // candidate is completely outside the viewport. Avoid unhiding every
    // label and forcing an SVG layout on each pan frame in an empty street.
    if (vacant) {
      const v = map.getContainer().getBoundingClientRect();
      if (vacant.box === baseSvg.getAttribute('viewBox') && svgRect.width === vacant.width &&
          svgRect.height === vacant.height && v.width === vacant.w && v.height === vacant.h &&
          Math.abs(svgRect.left - v.left - vacant.x) < vacant.gap &&
          Math.abs(svgRect.top - v.top - vacant.y) < vacant.gap &&
          labelNodes.every((n, i) => n.classList.contains('scene-label-destroyed') === vacant.destroyed[i])) return;
      vacant = null;
    }
    const pixelsPerWorldUnit = svgRect.width / (baseSvg.viewBox?.baseVal?.width || mapPackage.width);
    const tier = zoomTierForScale(pixelsPerWorldUnit);
    measuredZoom = zoom;
    if (baseSvg.dataset.zoomTier !== tier) baseSvg.dataset.zoomTier = tier;

    labelNodes.forEach(resetLabel);
    for (const node of labelNodes) {
      if (node.localName !== 'text' || !node.style) continue;
      node.style.fontSize = tier === 'detail' ? `${16 / pixelsPerWorldUnit}px` : '';
      node.style.strokeWidth = tier === 'detail' ? `${3 / pixelsPerWorldUnit}px` : '';
      node.style.letterSpacing = '0';
    }
    const visibleLabels = labelNodes
      .filter(node => {
        const visible = tierAllows(tier, node.dataset.minZoomTier, node.dataset.maxZoomTier);
        node.classList.toggle('map-label-hidden', !visible);
        return visible && !node.classList.contains('scene-label-destroyed');
      })
      .sort((left, right) => Number(right.dataset.labelPriority || 0) - Number(left.dataset.labelPriority || 0));

    if (!visibleLabels.length) return;

    const screen = map.getContainer().getBoundingClientRect();
    const viewport = rectBox(screen);
    const obstacleNodes = [...baseSvg.querySelectorAll('[data-label-obstacle="true"]')]
      .filter(node => !node.classList.contains('scene-destroyed'));
    const occupied = [...(map.getContainer().querySelectorAll?.('.rpg-token-v2, .token-v2-tooltip') || [])]
      .filter(node => node.style.visibility !== 'hidden')
      .map(node => rectBox(node.getBoundingClientRect()));

    // Independent labels can be measured before any placement writes. Custom
    // Text/HTML flow and nested labels/obstacles need sequential reads because
    // hiding an earlier label can move later labels without DOM containment.
    const canBatch = !visibleLabels.some(label => !independentSvgLabel(label, baseSvg) || obstacleNodes.some(obstacle =>
      obstacle === label || obstacle.contains(label) || label.contains(obstacle))
      || visibleLabels.some(other => other !== label && (other.contains(label) || label.contains(other))));
    const obstacleBoxes = canBatch ? obstacleNodes.map(node => ({ node, box: rectBox(node.getBoundingClientRect()) })) : null;
    const labelBoxes = canBatch ? new Map(visibleLabels.map(node => [node, rectBox(node.getBoundingClientRect())])) : null;

    let gap = Infinity;
    visibleLabels.forEach(node => {
      const ownFeatureId = node.dataset.labelAnchor || node.dataset.labelFor;
      const obstacles = obstacleBoxes
        ? obstacleBoxes.filter(({ node }) => node.dataset.featureId !== ownFeatureId).map(({ box }) => box)
        : obstacleNodes.filter(obstacle => obstacle.dataset.featureId !== ownFeatureId)
          .map(obstacle => rectBox(obstacle.getBoundingClientRect()));
      const placement = chooseLabelPlacement({
        box: labelBoxes ? labelBoxes.get(node) : rectBox(node.getBoundingClientRect()),
        candidates: parseCandidates(node.dataset.labelCandidates),
        occupied,
        obstacles,
        viewport,
        padding: tier === 'detail' ? 3 : 5,
      });
      if (canBatch && gap > 0) {
        const box = labelBoxes.get(node);
        for (const {x,y} of parseCandidates(node.dataset.labelCandidates)) {
          gap = Math.min(gap, Math.max(viewport.left - box.right - x, box.left + x - viewport.right,
            viewport.top - box.bottom - y, box.top + y - viewport.bottom));
        }
      }
      if (placement.overflow > 0 || placement.collisions > 0) {
        node.classList.add('map-label-hidden', 'map-label-collided');
        return;
      }
      const worldX = placement.offset.x / pixelsPerWorldUnit;
      const worldY = placement.offset.y / pixelsPerWorldUnit;
      const baseTransform = node.dataset.labelBaseTransform;
      const translation = `translate(${worldX.toFixed(2)} ${worldY.toFixed(2)})`;
      node.setAttribute('transform', baseTransform ? `${translation} ${baseTransform}` : translation);
      occupied.push(placement.box);
    });
    if (canBatch && Number.isFinite(gap) && gap > 1 && fonts?.status === 'loaded' && baseSvg.getAttribute('viewBox')) {
      vacant = {gap:gap - 1, box:baseSvg.getAttribute('viewBox'), width:svgRect.width, height:svgRect.height,
        x:svgRect.left - viewport.left, y:svgRect.top - viewport.top, w:screen.width, h:screen.height,
        destroyed:labelNodes.map(n=>n.classList.contains('scene-label-destroyed'))};
    }
  }

  function schedule() {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(refresh);
  }

  function destroy() {
    fonts?.removeEventListener?.('loading', forget);
    if (frame) cancelAnimationFrame(frame);
  }

  return { refresh, schedule, destroy };
}
