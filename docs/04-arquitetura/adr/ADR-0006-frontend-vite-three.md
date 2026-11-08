# ADR-0006 — Front com Vite + TypeScript + Three.js ESM

- Status: Aceito
- Data: 2026-11-08
- Requisitos: RNF-003, RNF-050, RNF-053

## Contexto e problema
O protótipo usa Three.js r128 por CDN (global `THREE`) e `OrbitControls` de `examples/js` (removido nas versões novas), além de `qrcodejs` por CDN.

## Decisão
- **Vite + TypeScript**, estrutura `core/ viewer/ ui/ exports/` do ROTEIRO.
- **Three.js atual** importado como ESM (`three` + `three/addons/controls/OrbitControls.js`), versão travada no lockfile; nenhuma CDN em runtime.
- UI em componentes leves: **Lit** (Web Components) ou **Svelte 5** — escolha final em *spike* de 2 dias com critérios de tamanho de bundle e acessibilidade (gera ADR-0006a). O *viewer* é independente do framework de UI.
- PWA (Workbox) para offline; IndexedDB via `idb`.
- `WebGLRenderer` hoje; `WebGPURenderer` avaliado quando estável nos navegadores-alvo.

## Consequências
- (+) Bundle controlado, sem dependência externa em runtime (resolve RSK-05).
- (−) Migração das APIs depreciadas do r128 (geometrias, materiais, `OrbitControls`).

## Confirmação
Lighthouse CI (LCP < 2,5 s, bundle inicial < 350 kB gzip), Playwright com rede desligada (RNF-053), axe-core.
