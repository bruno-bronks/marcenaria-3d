// Identidade nos serviços (SPEC-007, ADR-0015/0017): validação do access token JWT e regras de papel.
// Código de segurança compartilhado — uma cópia só, usada pelo projeto-svc e pelo producao-svc.
export * from "./identidade";
export { autenticadorOidc, type OpcoesOidc } from "./autenticador-oidc";
