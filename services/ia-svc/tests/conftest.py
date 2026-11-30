"""Cenários compartilhados: emissor de tokens RS256 local (no lugar do Zitadel) e configuração de teste.

Nenhum teste chama a API da Anthropic nem precisa de chave: o modelo é sempre um cliente falso ou o transporte httpx
interceptado pelo respx.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

from ia_svc.config import Config, ler_config

ISSUER = "https://auth.exemplo.com"
PROJETO = "398864433880760367"
ORG = "398856000000000001"
OUTRA_ORG = "398856000000000002"
URL_CHAVES = f"{ISSUER}/oauth/v2/keys"
PROJETO_SVC = "http://projeto-svc.teste"
CLAIM_ORG = "urn:zitadel:iam:user:resourceowner:id"
CLAIM_PAPEIS = f"urn:zitadel:iam:org:project:{PROJETO}:roles"


def env_base(**extra: str) -> dict[str, str]:
    return {"OIDC_ISSUER": ISSUER, "OIDC_AUDIENCE": PROJETO, "UPSTREAM_PROJETO": PROJETO_SVC, "LOG_LEVEL": "warn", **extra}


@pytest.fixture
def config() -> Config:
    # Valor fictício, só para o cliente existir; os testes nunca falam com a API real.
    return ler_config(env_base(ANTHROPIC_API_KEY="chave-ficticia-de-teste"))


@pytest.fixture
def config_sem_chave() -> Config:
    return ler_config(env_base())


def papeis(**por_papel: list[str]) -> dict[str, Any]:
    """Claim de papéis no formato do Zitadel: {"dono": {"<orgId>": "<domínio>"}}."""
    return {CLAIM_PAPEIS: {p: dict.fromkeys(orgs, "esquadro.exemplo.com") for p, orgs in por_papel.items()}}


@dataclass
class Emissor:
    chave: rsa.RSAPrivateKey
    kid: str

    @property
    def jwks(self) -> dict[str, Any]:
        jwk = RSAAlgorithm.to_jwk(self.chave.public_key(), as_dict=True)
        return {"keys": [{**jwk, "kid": self.kid, "alg": "RS256", "use": "sig"}]}

    def token(
        self,
        claims: dict[str, Any] | None = None,
        *,
        sub: str | None = "u1",
        org: str | None = ORG,
        iss: str = ISSUER,
        aud: str | list[str] = PROJETO,
        exp_em: int = 300,
        cabecalho: dict[str, Any] | None = None,
        sem: tuple[str, ...] = (),
    ) -> str:
        agora = int(time.time())
        corpo: dict[str, Any] = {"iss": iss, "aud": aud, "iat": agora, "exp": agora + exp_em}
        if sub is not None:
            corpo["sub"] = sub
        if org is not None:
            corpo[CLAIM_ORG] = org
        corpo.update(claims or {})
        for c in sem:
            corpo.pop(c, None)
        return jwt.encode(corpo, self.chave, algorithm="RS256", headers={"kid": self.kid, **(cabecalho or {})})

    def bearer(self, claims: dict[str, Any] | None = None, **kw: Any) -> str:
        return f"Bearer {self.token(claims, **kw)}"


def _novo_emissor(kid: str) -> Emissor:
    return Emissor(rsa.generate_private_key(public_exponent=65537, key_size=2048), kid)


@pytest.fixture(scope="session")
def emissor() -> Emissor:
    return _novo_emissor("k1")


@pytest.fixture(scope="session")
def outro_emissor() -> Emissor:
    return _novo_emissor("k1")  # mesmo kid, outra chave: assinatura forjada


@pytest.fixture(scope="session")
def fabrica_emissor() -> Callable[[str], Emissor]:
    return _novo_emissor


@pytest.fixture(autouse=True)
def sem_rede_para_o_provedor(monkeypatch: pytest.MonkeyPatch) -> None:
    """Rede de segurança: o transporte real do SDK (httpx2) falha em qualquer teste — nenhuma chamada sai para a API."""
    import httpx2

    async def proibido(*_a: object, **_k: object) -> httpx2.Response:
        raise AssertionError("teste tentou chamar a API real da Anthropic")

    monkeypatch.setattr(httpx2.AsyncHTTPTransport, "handle_async_request", proibido)
