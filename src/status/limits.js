// At six seconds per round, a single day is already 14,400 rounds.
// Keep the same bound in action data, saved effects, editors, server and MCP.
export const MAX_STATUS_DURATION = 1_000_000;
