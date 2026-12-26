// An effect stored on a scene piece is independent of the effect list on
// its actor. An unlinked piece also owns its actor's effects via actorDelta.
export function statusTarget(token, scope = 'actor') {
  if (scope === 'token') return { scope, targetId: String(token.id) };
  return token.actorLink === false
    ? { scope: 'syntheticActor', targetId: String(token.id) }
    : { scope: 'actor', targetId: String(token.actorId) };
}

// Some old campaigns stored control effects as neutral. Use the trusted
// definition rather than a label or category supplied by a player.
export function protectedStatus(definition) {
  const caps = definition?.capabilities;
  return definition?.category === 'debuff' || caps?.canMove === false ||
    caps?.canInteract === false || caps?.canActInCombat === false;
}
