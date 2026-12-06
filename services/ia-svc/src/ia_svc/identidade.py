"""Identidade (SPEC-007, ADR-0023 §8): porte fiel de `autenticadorOidc` e `tenantDaOrganizacao` (@esquadro/identidade).

Regras iguais às do TypeScript:
- `Authorization: Bearer <jwt>`; sem cabeçalho = não autenticado (`None`), esquema errado = `TokenInvalido`;
- RS256, `iss` exato, `aud` contendo o id do projeto, tolerância de relógio de 30 s;
- chaves de `${issuer}/oauth/v2/keys`, em cache (nova busca só para `kid` desconhecido, no máximo a cada 30 s);
- claims `sub` (texto) e `urn:zitadel:iam:user:resourceowner:id` (1 a 32 dígitos ASCII);
- papéis de `urn:zitadel:iam:org:project:<aud>:roles` só quando concedidos NESTA organização;
- tenant = UUIDv5(namespace fixo, "zitadel-org:<orgId>") — os vetores em tests/vetores_tenant.json vêm do pacote TS.

Diferença deliberada (mais estrita): `exp` é obrigatório (o jose só confere `exp` quando presente; o Zitadel sempre emite).
"""

from __future__ import annotations

import asyncio
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx
import jwt

Papel = Literal["dono", "projetista", "producao", "leitura"]
PAPEIS: tuple[Papel, ...] = ("dono", "projetista", "producao", "leitura")

# Namespace fixo do Esquadro para UUIDv5 (RFC 9562). Não mudar: mudaria o tenant de todos os dados.
NAMESPACE_TENANT = uuid.UUID("6f2b1c7e-3d4a-5b8c-9e0f-1a2b3c4d5e6f")
CLAIM_ORG = "urn:zitadel:iam:user:resourceowner:id"
# [0-9], não \d: em Python \d aceita dígitos Unicode (ex.: árabe-índicos); no JS, \d é só ASCII.
_ORG = re.compile(r"[0-9]{1,32}")
TOLERANCIA_S = 30
ESPERA_ENTRE_BUSCAS_S = 30.0  # cooldownDuration do jose
VALIDADE_CACHE_S = 600.0  # cacheMaxAge do jose (10 min)
TIMEOUT_JWKS_S = 5.0


class TokenInvalido(Exception):
    """Token presente e ruim → 401."""


class JwksIndisponivel(Exception):
    """Falha de rede ou resposta inválida ao buscar as chaves → 503, não 401."""


@dataclass(frozen=True)
class Identidade:
    tenant: str
    sujeito: str
    papeis: tuple[Papel, ...]
    organizacao: str


def tenant_da_organizacao(org_id: str) -> str:
    """Mesmo resultado de `tenantDaOrganizacao` (SHA-1 do namespace + nome em UTF-8, versão 5, variante RFC)."""
    return str(uuid.uuid5(NAMESPACE_TENANT, f"zitadel-org:{org_id}"))


def pode_usar_ia(identidade: Identidade) -> bool:
    """Débito e estorno no projeto-svc exigem dono ou projetista (os papéis que usam a IA no editor)."""
    return "dono" in identidade.papeis or "projetista" in identidade.papeis


def pode_perguntar(identidade: Identidade) -> bool:
    """`POST /v1/ia/perguntar` (SPEC-006 R20): dono, projetista e produção (quem monta consulta as fichas técnicas)."""
    return pode_usar_ia(identidade) or "producao" in identidade.papeis


def pode_sugerir_item(identidade: Identidade) -> bool:
    """`POST /v1/ia/sugerir-item` (SPEC-006 R26): dono e projetista, os papéis que gravam no catálogo da empresa."""
    return "dono" in identidade.papeis or "projetista" in identidade.papeis


def pode_rascunhar(identidade: Identidade) -> bool:
    """`POST /v1/ia/rascunho-fotos` (SPEC-006 R27): dono e projetista, os papéis que aplicam o rascunho no projeto."""
    return "dono" in identidade.papeis or "projetista" in identidade.papeis


def papeis_da_organizacao(brutos: object, org: str) -> tuple[Papel, ...]:
    """Formato do Zitadel: {"<papel>": {"<orgId>": "<domínio>"}} — só valem papéis concedidos NESTA organização."""
    if not isinstance(brutos, dict):
        return ()
    return tuple(p for p in PAPEIS if isinstance(brutos.get(p), dict) and org in brutos[p])


@dataclass
class ChavesRemotas:
    """JWKS remoto com cache, equivalente ao `createRemoteJWKSet` do jose."""

    url: str
    http: httpx.AsyncClient
    relogio: Any = time.monotonic
    _chaves: dict[str, jwt.PyJWK] = field(default_factory=dict)
    _sem_kid: list[jwt.PyJWK] = field(default_factory=list)
    _buscado_em: float | None = None
    _trava: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def _buscar(self) -> None:
        try:
            r = await self.http.get(self.url, timeout=TIMEOUT_JWKS_S)
            r.raise_for_status()
            conjunto = jwt.PyJWKSet.from_dict(r.json())
        except (httpx.HTTPError, ValueError, jwt.PyJWTError) as e:
            raise JwksIndisponivel(type(e).__name__) from None
        chaves: dict[str, jwt.PyJWK] = {}
        sem_kid: list[jwt.PyJWK] = []
        for chave in conjunto.keys:
            if chave.public_key_use not in (None, "sig"):
                continue
            if chave.key_id:
                chaves[chave.key_id] = chave
            else:
                sem_kid.append(chave)
        self._chaves, self._sem_kid, self._buscado_em = chaves, sem_kid, self.relogio()

    def _escolher(self, kid: str | None) -> jwt.PyJWK | None:
        if kid is not None:
            return self._chaves.get(kid)
        candidatas = list(self._chaves.values()) + self._sem_kid
        return candidatas[0] if len(candidatas) == 1 else None

    async def chave(self, kid: str | None) -> jwt.PyJWK:
        async with self._trava:
            agora = self.relogio()
            if self._buscado_em is None or agora - self._buscado_em > VALIDADE_CACHE_S:
                await self._buscar()
            escolhida = self._escolher(kid)
            if escolhida is None and self._buscado_em is not None and agora - self._buscado_em >= ESPERA_ENTRE_BUSCAS_S:
                await self._buscar()  # rotação de chave no Zitadel
                escolhida = self._escolher(kid)
        if escolhida is None:
            raise TokenInvalido("ERR_JWKS_NO_MATCHING_KEY")
        return escolhida


class Autenticador:
    def __init__(self, issuer: str, audiencia: str, chaves: ChavesRemotas) -> None:
        self.issuer = issuer
        self.audiencia = audiencia
        self.chaves = chaves
        self.claim_papeis = f"urn:zitadel:iam:org:project:{audiencia}:roles"

    async def __call__(self, cabecalho: str | None) -> Identidade | None:
        if not cabecalho:
            return None
        partes = cabecalho.split(" ")
        if partes[0].lower() != "bearer" or len(partes) < 2 or not partes[1]:
            raise TokenInvalido("esquema de autorização não suportado")
        identidade, _ = await self.validar(partes[1])
        return identidade

    async def validar(self, token: str) -> tuple[Identidade, dict[str, Any]]:
        """Valida o JWT (sem o prefixo Bearer) e devolve a identidade e as claims verificadas.

        As claims servem a quem precisa de uma regra a mais, como o `/mcp`, que exige o `client_id` do cliente MCP.
        """
        try:
            cabecalho_jwt = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise TokenInvalido("ERR_JWS_INVALID") from None
        if cabecalho_jwt.get("alg") != "RS256":
            raise TokenInvalido("ERR_JOSE_ALG_NOT_ALLOWED")
        kid = cabecalho_jwt.get("kid")
        chave = await self.chaves.chave(kid if isinstance(kid, str) else None)
        try:
            payload: dict[str, Any] = jwt.decode(
                token,
                chave.key,
                algorithms=["RS256"],
                audience=self.audiencia,
                issuer=self.issuer,
                leeway=TOLERANCIA_S,
                options={"require": ["exp"]},
            )
        except jwt.PyJWTError as e:
            raise TokenInvalido(type(e).__name__) from None
        org = payload.get(CLAIM_ORG)
        sub = payload.get("sub")
        if not isinstance(sub, str) or not isinstance(org, str) or not _ORG.fullmatch(org):
            raise TokenInvalido("claims obrigatórias ausentes")
        papeis = papeis_da_organizacao(payload.get(self.claim_papeis), org)
        return Identidade(tenant=tenant_da_organizacao(org), sujeito=sub, papeis=papeis, organizacao=org), payload


def autenticador_oidc(issuer: str, audiencia: str, http: httpx.AsyncClient) -> Autenticador:
    return Autenticador(issuer, audiencia, ChavesRemotas(f"{issuer}/oauth/v2/keys", http))
