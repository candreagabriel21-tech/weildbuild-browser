// ═══════════════════════════════════════════════════════════════════
// WeildScript — public API (v1.0)
// ═══════════════════════════════════════════════════════════════════
// WeildBuild's written language. Compiles to the same WeildCodeRule
// model the blocks editor produces, so both views edit the same data:
//
//   text  ──parseWeildScript──►  WeildCodeRule[]  ──emitWeildScript──►  text
//

export { parseWeildScript } from './ws-parse';
export type { WsIdHints } from './ws-parse';
export { emitWeildScript, emitRuleSnippet } from './ws-emit';
export type { WsEmitResult } from './ws-emit';
export { highlightWeildScript, WS_CHEATSHEET } from './ws-highlight';
export type { WsCheatSection, WsCheatItem } from './ws-highlight';
export type { WsDiagnostic, WsParseResult } from './ws-shared';
export { TRIGGER_SYNTAX } from './ws-triggers';
export { ACTION_SYNTAX } from './ws-actions';
