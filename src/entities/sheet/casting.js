export function castingAllocations(container) {
  return Array.from(container.querySelectorAll('[data-casting-source]'), block => ({
    castingSourceId: block.dataset.castingSource,
    casterLevel: block.querySelector('[data-casting-cl]').valueAsNumber,
    spellSlots: Object.fromEntries(Array.from(block.querySelectorAll('[data-allocate-rank]'), row =>
      [row.dataset.allocateRank, { current: row.querySelector('[data-current]').valueAsNumber,
        max: row.querySelector('[data-max]').valueAsNumber }])),
  }));
}
