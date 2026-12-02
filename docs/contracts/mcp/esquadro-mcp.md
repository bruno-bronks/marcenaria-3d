# Contrato do servidor MCP do Esquadro 3D (versão 1.0.0)

- Requisitos: SPEC-006 R13 e R25; Z42; [ADR-0026](../../04-arquitetura/adr/ADR-0026-servidor-mcp.md)
- Implementação: `services/ia-svc/src/ia_svc/{servidor_mcp,ferramentas_mcp,fontes_mcp}.py`
- Os esquemas no fim deste documento são **gerados do servidor** (`services/ia-svc/tests/contrato_mcp.py`), e o teste `tests/test_contrato_mcp.py` falha se o documento e o código divergirem.

## 1. Transporte e descoberta

| Item | Valor |
|---|---|
| Endpoint | `POST https://marcenaria.bronks.ia.br/mcp` (*Streamable HTTP*, sem estado e com respostas JSON) |
| Versões do protocolo | as do SDK `mcp` 2.3.0: de `2024-11-05` a `2025-11-25` (com *handshake*) e `2026-07-28` (sem estado) |
| Sessão | nenhuma (sem `Mcp-Session-Id`): cada requisição traz o token |
| Corpo máximo | 64 KiB (o mesmo no nginx e no SDK) |
| PRM (RFC 9728) | `GET https://marcenaria.bronks.ia.br/.well-known/oauth-protected-resource/mcp` |
| Host e Origin | `Host` precisa ser `marcenaria.bronks.ia.br`, senão a resposta é `421`. `Origin`, quando vem, precisa ser a própria origem, `https://claude.ai` ou `https://claude.com`, senão é `403` |

PRM publicada:

```json
{
  "resource": "https://marcenaria.bronks.ia.br/mcp",
  "authorization_servers": ["<OIDC_ISSUER, sem barra no fim>"],
  "scopes_supported": [
    "openid",
    "offline_access",
    "urn:zitadel:iam:user:resourceowner",
    "urn:zitadel:iam:org:project:id:<OIDC_AUDIENCE>:aud",
    "urn:zitadel:iam:org:projects:roles"
  ],
  "bearer_methods_supported": ["header"],
  "resource_name": "Esquadro 3D"
}
```

## 2. Autenticação

- `Authorization: Bearer <token de acesso JWT do Zitadel>`.
- O token é validado como no resto do `ia-svc`: assinatura RS256 pelo JWKS do emissor, `iss` exato, `aud` com o id do projeto, `exp` obrigatório e o *resource owner* (organização) presente. Além disso, `client_id` (ou `azp`, quando `client_id` não vem) precisa ser igual a `IA_MCP_CLIENT_ID`, o aplicativo "Esquadro MCP".
- Sem token, token inválido ou token de outro aplicativo: `401` com `WWW-Authenticate: Bearer error="invalid_token", error_description="Authentication required", resource_metadata="https://marcenaria.bronks.ia.br/.well-known/oauth-protected-resource/mcp"`.
- Chaves do Zitadel inacessíveis: `503 SERVICO_INDISPONIVEL` (problem+json). Não é `401`, para o cliente não refazer o login à toa.
- Servidor sem `IA_MCP_CLIENT_ID` ou `IA_MCP_RECURSO`: `/mcp` e PRM respondem `503 MCP_DESLIGADO`.
- `scopes_supported` lista o que o cliente precisa pedir ao Zitadel: `urn:zitadel:iam:user:resourceowner` põe a organização (o tenant) no token, e sem ela o token é recusado; a audience do projeto põe o projeto no `aud`; `urn:zitadel:iam:org:projects:roles` põe os papéis; `offline_access` dá o refresh token.
- Não há escopo exigido no token. A permissão vem dos **papéis** do usuário na organização, que o Zitadel põe no token pelo escopo `urn:zitadel:iam:org:projects:roles`.

## 3. Ferramentas

Todas têm `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` e `openWorldHint: false`. Nenhuma grava nada, chama o modelo ou gasta crédito. Dinheiro vai em centavos e medidas em mm.

| Ferramenta | Papéis | Fonte (com o token do usuário) | Observações |
|---|---|---|---|
| `listar_projetos` | dono, projetista, produção, leitura | `GET /v1/projetos?limite=100` (projeto-svc) | Projetos ativos, do mais recente ao mais antigo (os 100 primeiros). `busca` ignora maiúsculas e acentos. `cursor` é o deslocamento devolvido em `proximoCursor` |
| `obter_projeto` | todos | `GET /v1/projetos/{id}` e `GET /v1/catalogo/itens` (projeto-svc) | Nome, ambiente e módulos (medidas, posição, materiais e ferragens com nome), além da revisão. **Nunca** inclui `client` (cliente final), `settings` (valores comerciais) nem os ajustes de peça (`ov`). O nome de um item sai do catálogo da empresa e, na falta dele, do catálogo base; se não houver nome, vai a referência |
| `buscar_catalogo` | todos | `POST /interno/catalogo/buscar` (projeto-svc) | Catálogo efetivo pontuado (R7), com preços e o mapa de compatibilidade (R24) e sem as notas |
| `calcular_corte` | dono, projetista, produção | `POST /interno/engenharia/simular` (producao-svc) | Chapas por material e espessura, aproveitamento, peças, metros de fita, retalhos e `temSobra`. Quando `temSobra` é verdadeiro, o texto avisa que há peça maior que a chapa |
| `gerar_orcamento` | dono, projetista | a mesma simulação | `situacao` é sempre `"simulação, não emitida"`: nada é gravado e nenhum número de orçamento é gerado. Se a fonte devolver `orcamento: null`, o resultado é `insufficient_scope` |
| `revisar_projeto` | todos | a mesma simulação | A revisão determinística do core (R18, R22), sem IA, com a contagem por severidade |

O resultado de sucesso traz `structuredContent`, conforme o `outputSchema` da ferramenta, e um texto curto em pt-BR em `content[0]`.

## 4. Erros da ferramenta

Um erro da ferramenta é um resultado com `isError: true`, `structuredContent: { "erro": <código>, "mensagem": <texto em pt-BR> }` e o texto `"<mensagem> (erro: <código>)"`. Nenhum erro inclui detalhe interno, como status, URL, *stack* ou dados de outra empresa.

| Código | Quando |
|---|---|
| `insufficient_scope` | O papel do usuário não permite a ferramenta (a mensagem diz o papel exigido), a fonte respondeu `403` ou o orçamento veio `null` |
| `rate_limited` | Mais de 30 chamadas de ferramenta por minuto do mesmo usuário (tenant + sujeito), numa janela deslizante e em memória |
| `nao_encontrado` | Projeto inexistente **na empresa do token**: um projeto de outra empresa cai aqui, pela RLS |
| `projeto_nao_processavel` | O core não conseguiu calcular o projeto (`422 PROJETO_NAO_PROCESSAVEL`) |
| `entrada_invalida` | A fonte recusou o pedido (outro `422`) |
| `nao_autenticado` | A fonte recusou o token (`401`), por exemplo uma sessão revogada no meio do caminho |
| `indisponivel` | Rede, *timeout*, `5xx`, `413` ou resposta fora do contrato, e também qualquer falha inesperada |

Argumentos fora do `inputSchema` são recusados pelo SDK com `isError: true` e uma mensagem de validação, antes de chegar a qualquer fonte.

## 5. Lista fechada de chamadas de saída (Z42)

`GET /v1/projetos`, `GET /v1/projetos/{id}`, `GET /v1/catalogo/itens`, `POST /interno/catalogo/buscar` (projeto-svc) e `POST /interno/engenharia/simular` (producao-svc). O cliente confere a lista antes de cada envio (`ROTAS_PERMITIDAS`), e um teste de propriedade com Hypothesis confere, do lado de quem recebe, que nenhuma combinação de ferramenta e argumentos sai dela, e que toda chamada leva o token do próprio usuário.

## 6. Auditoria

Cada chamada gera um log `mcp.ferramenta` com `mcp.ferramenta`, `tenant`, `sujeito`, `projetoId` (quando houver), `resultado` (`ok` ou o código do erro) e `ms`. Cada chamada a uma fonte gera um log `mcp.fonte` com o método e o modelo do caminho, o status e `ms`. Os textos livres (`busca`, `termo`) e o token nunca vão para o log.

## 7. Esquemas (gerados)

<!-- esquemas:inicio (gerado por services/ia-svc/tests/contrato_mcp.py; não edite à mão) -->

### `listar_projetos`

```json
{
  "name": "listar_projetos",
  "title": "Listar projetos",
  "papeis": [
    "dono",
    "projetista",
    "producao",
    "leitura"
  ],
  "description": "Lista os projetos ativos da sua empresa, do mais recente para o mais antigo (até 100).",
  "inputSchema": {
    "properties": {
      "busca": {
        "anyOf": [
          {
            "maxLength": 100,
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": null,
        "description": "Parte do nome do projeto (sem diferença de maiúsculas e acentos).",
        "title": "Busca"
      },
      "limite": {
        "default": 20,
        "description": "Projetos por página.",
        "maximum": 50,
        "minimum": 1,
        "title": "Limite",
        "type": "integer"
      },
      "cursor": {
        "anyOf": [
          {
            "pattern": "^[0-9]{1,3}$",
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": null,
        "description": "O `proximoCursor` da página anterior.",
        "title": "Cursor"
      }
    },
    "title": "listar_projetosArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "ProjetoListado": {
        "additionalProperties": false,
        "properties": {
          "id": {
            "description": "Identificador do projeto (use em obter_projeto e nas simulações).",
            "title": "Id",
            "type": "string"
          },
          "nome": {
            "title": "Nome",
            "type": "string"
          },
          "revisao": {
            "description": "Revisão atual do projeto.",
            "title": "Revisao",
            "type": "integer"
          },
          "modulos": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "description": "Quantidade de módulos.",
            "title": "Modulos"
          },
          "atualizadoEm": {
            "description": "Data e hora da última alteração (ISO 8601).",
            "title": "Atualizadoem",
            "type": "string"
          }
        },
        "required": [
          "id",
          "nome",
          "revisao",
          "modulos",
          "atualizadoEm"
        ],
        "title": "ProjetoListado",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "itens": {
        "items": {
          "$ref": "#/$defs/ProjetoListado"
        },
        "title": "Itens",
        "type": "array"
      },
      "proximoCursor": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Passe em `cursor` para a próxima página; null = fim da lista.",
        "title": "Proximocursor"
      }
    },
    "required": [
      "itens",
      "proximoCursor"
    ],
    "title": "SaidaListarProjetos",
    "type": "object"
  }
}
```

### `obter_projeto`

```json
{
  "name": "obter_projeto",
  "title": "Obter projeto",
  "papeis": [
    "dono",
    "projetista",
    "producao",
    "leitura"
  ],
  "description": "Mostra um projeto da sua empresa: nome, ambiente, módulos (medidas, posição, materiais e ferragens) e revisão.\n\n        Não inclui dados do cliente final nem valores comerciais.\n        ",
  "inputSchema": {
    "properties": {
      "projetoId": {
        "description": "Identificador do projeto (de listar_projetos).",
        "pattern": "^[A-Za-z0-9_.-]{1,64}$",
        "title": "Projetoid",
        "type": "string"
      }
    },
    "required": [
      "projetoId"
    ],
    "title": "obter_projetoArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "FerragensModulo": {
        "additionalProperties": false,
        "properties": {
          "dobradica": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          },
          "corredica": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          },
          "puxador": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "dobradica",
          "corredica",
          "puxador"
        ],
        "title": "FerragensModulo",
        "type": "object"
      },
      "ItemUsado": {
        "additionalProperties": false,
        "properties": {
          "ref": {
            "title": "Ref",
            "type": "string"
          },
          "nome": {
            "title": "Nome",
            "type": "string"
          }
        },
        "required": [
          "ref",
          "nome"
        ],
        "title": "ItemUsado",
        "type": "object"
      },
      "MateriaisModulo": {
        "additionalProperties": false,
        "properties": {
          "caixa": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          },
          "frente": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          },
          "fundo": {
            "anyOf": [
              {
                "$ref": "#/$defs/ItemUsado"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "caixa",
          "frente",
          "fundo"
        ],
        "title": "MateriaisModulo",
        "type": "object"
      },
      "Medidas": {
        "additionalProperties": false,
        "properties": {
          "largura": {
            "description": "mm",
            "title": "Largura",
            "type": "number"
          },
          "profundidade": {
            "description": "mm",
            "title": "Profundidade",
            "type": "number"
          },
          "altura": {
            "description": "mm",
            "title": "Altura",
            "type": "number"
          }
        },
        "required": [
          "largura",
          "profundidade",
          "altura"
        ],
        "title": "Medidas",
        "type": "object"
      },
      "ModuloResumido": {
        "additionalProperties": false,
        "properties": {
          "id": {
            "title": "Id",
            "type": "string"
          },
          "tipo": {
            "title": "Tipo",
            "type": "string"
          },
          "nome": {
            "title": "Nome",
            "type": "string"
          },
          "medidas": {
            "$ref": "#/$defs/Medidas"
          },
          "espessura": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "description": "Espessura da caixa, mm.",
            "title": "Espessura"
          },
          "posicao": {
            "$ref": "#/$defs/Posicao"
          },
          "portas": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "title": "Portas"
          },
          "gavetas": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "title": "Gavetas"
          },
          "prateleiras": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "title": "Prateleiras"
          },
          "divisorias": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "title": "Divisorias"
          },
          "materiais": {
            "$ref": "#/$defs/MateriaisModulo"
          },
          "ferragens": {
            "$ref": "#/$defs/FerragensModulo"
          }
        },
        "required": [
          "id",
          "tipo",
          "nome",
          "medidas",
          "espessura",
          "posicao",
          "portas",
          "gavetas",
          "prateleiras",
          "divisorias",
          "materiais",
          "ferragens"
        ],
        "title": "ModuloResumido",
        "type": "object"
      },
      "Posicao": {
        "additionalProperties": false,
        "properties": {
          "x": {
            "description": "mm",
            "title": "X",
            "type": "number"
          },
          "y": {
            "description": "mm, altura do chão",
            "title": "Y",
            "type": "number"
          },
          "z": {
            "description": "mm",
            "title": "Z",
            "type": "number"
          },
          "rotacao": {
            "description": "graus (0, 90, 180 ou 270)",
            "title": "Rotacao",
            "type": "integer"
          }
        },
        "required": [
          "x",
          "y",
          "z",
          "rotacao"
        ],
        "title": "Posicao",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "id": {
        "title": "Id",
        "type": "string"
      },
      "nome": {
        "title": "Nome",
        "type": "string"
      },
      "revisao": {
        "title": "Revisao",
        "type": "integer"
      },
      "atualizadoEm": {
        "title": "Atualizadoem",
        "type": "string"
      },
      "ambiente": {
        "anyOf": [
          {
            "$ref": "#/$defs/Medidas"
          },
          {
            "type": "null"
          }
        ]
      },
      "modulos": {
        "items": {
          "$ref": "#/$defs/ModuloResumido"
        },
        "title": "Modulos",
        "type": "array"
      }
    },
    "required": [
      "id",
      "nome",
      "revisao",
      "atualizadoEm",
      "ambiente",
      "modulos"
    ],
    "title": "SaidaObterProjeto",
    "type": "object"
  }
}
```

### `buscar_catalogo`

```json
{
  "name": "buscar_catalogo",
  "title": "Buscar no catálogo",
  "papeis": [
    "dono",
    "projetista",
    "producao",
    "leitura"
  ],
  "description": "Busca no catálogo efetivo da sua empresa: preços em centavos e o mapa de compatibilidade de cada item.",
  "inputSchema": {
    "properties": {
      "termo": {
        "description": "Nome, referência, fabricante ou uso do item.",
        "maxLength": 100,
        "minLength": 2,
        "title": "Termo",
        "type": "string"
      },
      "tipo": {
        "anyOf": [
          {
            "enum": [
              "chapa",
              "fundo",
              "dobradica",
              "corredica",
              "puxador",
              "acessorio"
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": null,
        "description": "Filtra por tipo de item.",
        "title": "Tipo"
      },
      "limite": {
        "default": 10,
        "description": "Máximo de itens.",
        "maximum": 20,
        "minimum": 1,
        "title": "Limite",
        "type": "integer"
      }
    },
    "required": [
      "termo"
    ],
    "title": "buscar_catalogoArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "CompatibilidadeItem": {
        "properties": {
          "substitutos": {
            "items": {
              "$ref": "#/$defs/ItemNome"
            },
            "maxItems": 50,
            "title": "Substitutos",
            "type": "array"
          },
          "incompativelCom": {
            "items": {
              "$ref": "#/$defs/ItemNome"
            },
            "maxItems": 100,
            "title": "Incompativelcom",
            "type": "array"
          },
          "exige": {
            "items": {
              "discriminator": {
                "mapping": {
                  "comprimentos_corredica": "#/$defs/ComprimentosCorredica",
                  "espessura_porta": "#/$defs/EspessuraPorta"
                },
                "propertyName": "tipo"
              },
              "oneOf": [
                {
                  "$ref": "#/$defs/EspessuraPorta"
                },
                {
                  "$ref": "#/$defs/ComprimentosCorredica"
                }
              ]
            },
            "maxItems": 10,
            "title": "Exige",
            "type": "array"
          }
        },
        "title": "CompatibilidadeItem",
        "type": "object"
      },
      "ComprimentosCorredica": {
        "properties": {
          "tipo": {
            "const": "comprimentos_corredica",
            "title": "Tipo",
            "type": "string"
          },
          "valores": {
            "items": {
              "type": "number"
            },
            "maxItems": 50,
            "title": "Valores",
            "type": "array"
          }
        },
        "required": [
          "tipo",
          "valores"
        ],
        "title": "ComprimentosCorredica",
        "type": "object"
      },
      "EspessuraPorta": {
        "properties": {
          "tipo": {
            "const": "espessura_porta",
            "title": "Tipo",
            "type": "string"
          },
          "min": {
            "title": "Min",
            "type": "number"
          },
          "max": {
            "title": "Max",
            "type": "number"
          }
        },
        "required": [
          "tipo",
          "min",
          "max"
        ],
        "title": "EspessuraPorta",
        "type": "object"
      },
      "ItemCatalogoMcp": {
        "additionalProperties": false,
        "properties": {
          "ref": {
            "title": "Ref",
            "type": "string"
          },
          "nome": {
            "title": "Nome",
            "type": "string"
          },
          "fabricante": {
            "title": "Fabricante",
            "type": "string"
          },
          "tipo": {
            "enum": [
              "chapa",
              "fundo",
              "dobradica",
              "corredica",
              "puxador",
              "acessorio"
            ],
            "title": "Tipo",
            "type": "string"
          },
          "precosCentavos": {
            "anyOf": [
              {
                "additionalProperties": {
                  "type": "integer"
                },
                "type": "object"
              },
              {
                "type": "null"
              }
            ],
            "description": "Chapa e fundo: espessura em mm → preço da chapa em centavos.",
            "title": "Precoscentavos"
          },
          "precoCentavos": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "description": "Ferragens e acessórios: preço unitário em centavos.",
            "title": "Precocentavos"
          },
          "fitaCentavosPorMetro": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "description": "Fita de borda do material, em centavos por metro.",
            "title": "Fitacentavospormetro"
          },
          "compatibilidade": {
            "$ref": "#/$defs/CompatibilidadeItem"
          }
        },
        "required": [
          "ref",
          "nome",
          "fabricante",
          "tipo",
          "precosCentavos",
          "precoCentavos",
          "fitaCentavosPorMetro",
          "compatibilidade"
        ],
        "title": "ItemCatalogoMcp",
        "type": "object"
      },
      "ItemNome": {
        "properties": {
          "ref": {
            "maxLength": 64,
            "minLength": 1,
            "title": "Ref",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          }
        },
        "required": [
          "ref",
          "nome"
        ],
        "title": "ItemNome",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "itens": {
        "items": {
          "$ref": "#/$defs/ItemCatalogoMcp"
        },
        "title": "Itens",
        "type": "array"
      }
    },
    "required": [
      "itens"
    ],
    "title": "SaidaBuscarCatalogo",
    "type": "object"
  }
}
```

### `calcular_corte`

```json
{
  "name": "calcular_corte",
  "title": "Calcular o plano de corte",
  "papeis": [
    "dono",
    "projetista",
    "producao"
  ],
  "description": "Simula o plano de corte de um projeto salvo: chapas por material e espessura, aproveitamento, peças, fita e sobras.\n\n        Nada é gravado.\n        ",
  "inputSchema": {
    "properties": {
      "projetoId": {
        "description": "Identificador do projeto (de listar_projetos).",
        "pattern": "^[A-Za-z0-9_.-]{1,64}$",
        "title": "Projetoid",
        "type": "string"
      }
    },
    "required": [
      "projetoId"
    ],
    "title": "calcular_corteArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "ChapaSimulada": {
        "properties": {
          "material": {
            "maxLength": 64,
            "title": "Material",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          },
          "espessura": {
            "minimum": 0,
            "title": "Espessura",
            "type": "number"
          },
          "quantidade": {
            "minimum": 0,
            "title": "Quantidade",
            "type": "integer"
          },
          "aproveitamento": {
            "maximum": 1,
            "minimum": 0,
            "title": "Aproveitamento",
            "type": "number"
          }
        },
        "required": [
          "material",
          "nome",
          "espessura",
          "quantidade",
          "aproveitamento"
        ],
        "title": "ChapaSimulada",
        "type": "object"
      },
      "CorteSimulado": {
        "properties": {
          "totalChapas": {
            "minimum": 0,
            "title": "Totalchapas",
            "type": "integer"
          },
          "chapas": {
            "items": {
              "$ref": "#/$defs/ChapaSimulada"
            },
            "maxItems": 200,
            "title": "Chapas",
            "type": "array"
          },
          "pecas": {
            "minimum": 0,
            "title": "Pecas",
            "type": "integer"
          },
          "metrosFita": {
            "minimum": 0,
            "title": "Metrosfita",
            "type": "number"
          },
          "retalhos": {
            "items": {
              "$ref": "#/$defs/RetalhoSimulado"
            },
            "maxItems": 50,
            "title": "Retalhos",
            "type": "array"
          },
          "temSobra": {
            "default": false,
            "title": "Temsobra",
            "type": "boolean"
          }
        },
        "required": [
          "totalChapas",
          "chapas",
          "pecas",
          "metrosFita"
        ],
        "title": "CorteSimulado",
        "type": "object"
      },
      "ProjetoSimulado": {
        "properties": {
          "id": {
            "maxLength": 64,
            "title": "Id",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          },
          "revisao": {
            "minimum": 0,
            "title": "Revisao",
            "type": "integer"
          }
        },
        "required": [
          "id",
          "nome",
          "revisao"
        ],
        "title": "ProjetoSimulado",
        "type": "object"
      },
      "RetalhoSimulado": {
        "properties": {
          "material": {
            "maxLength": 64,
            "title": "Material",
            "type": "string"
          },
          "espessura": {
            "minimum": 0,
            "title": "Espessura",
            "type": "number"
          },
          "comprimento": {
            "minimum": 0,
            "title": "Comprimento",
            "type": "number"
          },
          "largura": {
            "minimum": 0,
            "title": "Largura",
            "type": "number"
          }
        },
        "required": [
          "material",
          "espessura",
          "comprimento",
          "largura"
        ],
        "title": "RetalhoSimulado",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "projeto": {
        "$ref": "#/$defs/ProjetoSimulado"
      },
      "corte": {
        "$ref": "#/$defs/CorteSimulado"
      }
    },
    "required": [
      "projeto",
      "corte"
    ],
    "title": "SaidaCalcularCorte",
    "type": "object"
  }
}
```

### `gerar_orcamento`

```json
{
  "name": "gerar_orcamento",
  "title": "Simular orçamento",
  "papeis": [
    "dono",
    "projetista"
  ],
  "description": "Simula o orçamento de um projeto salvo com a configuração comercial da empresa.\n\n        É uma simulação, não emitida: nada é gravado e nenhum número de orçamento é gerado.\n        ",
  "inputSchema": {
    "properties": {
      "projetoId": {
        "description": "Identificador do projeto (de listar_projetos).",
        "pattern": "^[A-Za-z0-9_.-]{1,64}$",
        "title": "Projetoid",
        "type": "string"
      }
    },
    "required": [
      "projetoId"
    ],
    "title": "gerar_orcamentoArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "ConfigComercial": {
        "properties": {
          "margem": {
            "title": "Margem",
            "type": "number"
          },
          "impostos": {
            "title": "Impostos",
            "type": "number"
          },
          "descontoVista": {
            "title": "Descontovista",
            "type": "number"
          },
          "parcelas": {
            "title": "Parcelas",
            "type": "integer"
          },
          "validade": {
            "title": "Validade",
            "type": "integer"
          }
        },
        "required": [
          "margem",
          "impostos",
          "descontoVista",
          "parcelas",
          "validade"
        ],
        "title": "ConfigComercial",
        "type": "object"
      },
      "GrupoCusto": {
        "properties": {
          "grupo": {
            "maxLength": 60,
            "title": "Grupo",
            "type": "string"
          },
          "centavos": {
            "title": "Centavos",
            "type": "integer"
          }
        },
        "required": [
          "grupo",
          "centavos"
        ],
        "title": "GrupoCusto",
        "type": "object"
      },
      "OrcamentoSimulado": {
        "properties": {
          "totalCentavos": {
            "title": "Totalcentavos",
            "type": "integer"
          },
          "grupos": {
            "items": {
              "$ref": "#/$defs/GrupoCusto"
            },
            "maxItems": 20,
            "title": "Grupos",
            "type": "array"
          },
          "config": {
            "$ref": "#/$defs/ConfigComercial"
          }
        },
        "required": [
          "totalCentavos",
          "grupos",
          "config"
        ],
        "title": "OrcamentoSimulado",
        "type": "object"
      },
      "ProjetoSimulado": {
        "properties": {
          "id": {
            "maxLength": 64,
            "title": "Id",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          },
          "revisao": {
            "minimum": 0,
            "title": "Revisao",
            "type": "integer"
          }
        },
        "required": [
          "id",
          "nome",
          "revisao"
        ],
        "title": "ProjetoSimulado",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "projeto": {
        "$ref": "#/$defs/ProjetoSimulado"
      },
      "situacao": {
        "const": "simulação, não emitida",
        "description": "Sempre simulação: nada é gravado e nenhum número de orçamento é gerado.",
        "title": "Situacao",
        "type": "string"
      },
      "orcamento": {
        "$ref": "#/$defs/OrcamentoSimulado"
      }
    },
    "required": [
      "projeto",
      "situacao",
      "orcamento"
    ],
    "title": "SaidaGerarOrcamento",
    "type": "object"
  }
}
```

### `revisar_projeto`

```json
{
  "name": "revisar_projeto",
  "title": "Revisar projeto",
  "papeis": [
    "dono",
    "projetista",
    "producao",
    "leitura"
  ],
  "description": "Revisão determinística de um projeto salvo (regras de engenharia e de compatibilidade do core, sem IA).",
  "inputSchema": {
    "properties": {
      "projetoId": {
        "description": "Identificador do projeto (de listar_projetos).",
        "pattern": "^[A-Za-z0-9_.-]{1,64}$",
        "title": "Projetoid",
        "type": "string"
      }
    },
    "required": [
      "projetoId"
    ],
    "title": "revisar_projetoArguments",
    "type": "object"
  },
  "outputSchema": {
    "$defs": {
      "AchadoRevisao": {
        "description": "Schema `AchadoRevisao`. `modulo` = índice em `modulos`; null = projeto inteiro.\n\nLido da rota interna com `extra=\"ignore\"` (campo novo do core não derruba a revisão); serializado só com os campos\ndo contrato (additionalProperties: false). `troca` só existe em achado de regra (Z39).",
        "properties": {
          "id": {
            "maxLength": 120,
            "minLength": 1,
            "title": "Id",
            "type": "string"
          },
          "origem": {
            "enum": [
              "regra",
              "ia"
            ],
            "title": "Origem",
            "type": "string"
          },
          "severidade": {
            "enum": [
              "alta",
              "media",
              "baixa"
            ],
            "title": "Severidade",
            "type": "string"
          },
          "categoria": {
            "enum": [
              "geometria",
              "ergonomia",
              "estrutura",
              "ferragens",
              "aproveitamento",
              "custo",
              "outros"
            ],
            "title": "Categoria",
            "type": "string"
          },
          "modulo": {
            "anyOf": [
              {
                "minimum": 0,
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "title": "Modulo"
          },
          "moduloId": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ],
            "default": null,
            "title": "Moduloid"
          },
          "codigo": {
            "maxLength": 60,
            "minLength": 1,
            "title": "Codigo",
            "type": "string"
          },
          "mensagem": {
            "maxLength": 500,
            "title": "Mensagem",
            "type": "string"
          },
          "sugestao": {
            "anyOf": [
              {
                "maxLength": 500,
                "type": "string"
              },
              {
                "type": "null"
              }
            ],
            "default": null,
            "title": "Sugestao"
          },
          "troca": {
            "anyOf": [
              {
                "$ref": "#/$defs/TrocaSugerida"
              },
              {
                "type": "null"
              }
            ],
            "default": null
          }
        },
        "required": [
          "id",
          "origem",
          "severidade",
          "categoria",
          "modulo",
          "codigo",
          "mensagem"
        ],
        "title": "AchadoRevisao",
        "type": "object"
      },
      "ContagemAchados": {
        "additionalProperties": false,
        "properties": {
          "alta": {
            "title": "Alta",
            "type": "integer"
          },
          "media": {
            "title": "Media",
            "type": "integer"
          },
          "baixa": {
            "title": "Baixa",
            "type": "integer"
          }
        },
        "required": [
          "alta",
          "media",
          "baixa"
        ],
        "title": "ContagemAchados",
        "type": "object"
      },
      "ProjetoSimulado": {
        "properties": {
          "id": {
            "maxLength": 64,
            "title": "Id",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          },
          "revisao": {
            "minimum": 0,
            "title": "Revisao",
            "type": "integer"
          }
        },
        "required": [
          "id",
          "nome",
          "revisao"
        ],
        "title": "ProjetoSimulado",
        "type": "object"
      },
      "SubstitutoTroca": {
        "properties": {
          "ref": {
            "maxLength": 64,
            "minLength": 1,
            "title": "Ref",
            "type": "string"
          },
          "nome": {
            "maxLength": 200,
            "title": "Nome",
            "type": "string"
          },
          "motivo": {
            "enum": [
              "cadastrado",
              "mesmo-tipo"
            ],
            "title": "Motivo",
            "type": "string"
          }
        },
        "required": [
          "ref",
          "nome",
          "motivo"
        ],
        "title": "SubstitutoTroca",
        "type": "object"
      },
      "TrocaSugerida": {
        "description": "Schema `TrocaSugerida` (contrato 1.24.0; SPEC-006 R22, R23). Só nos achados de regra: a IA nunca cria nem altera.",
        "properties": {
          "campo": {
            "enum": [
              "mat",
              "matF",
              "matB",
              "hinge",
              "slide",
              "handle"
            ],
            "title": "Campo",
            "type": "string"
          },
          "atual": {
            "maxLength": 64,
            "minLength": 1,
            "title": "Atual",
            "type": "string"
          },
          "substitutos": {
            "items": {
              "$ref": "#/$defs/SubstitutoTroca"
            },
            "maxItems": 5,
            "minItems": 1,
            "title": "Substitutos",
            "type": "array"
          }
        },
        "required": [
          "campo",
          "atual",
          "substitutos"
        ],
        "title": "TrocaSugerida",
        "type": "object"
      }
    },
    "additionalProperties": false,
    "properties": {
      "projeto": {
        "$ref": "#/$defs/ProjetoSimulado"
      },
      "achados": {
        "items": {
          "$ref": "#/$defs/AchadoRevisao"
        },
        "title": "Achados",
        "type": "array"
      },
      "porSeveridade": {
        "$ref": "#/$defs/ContagemAchados"
      }
    },
    "required": [
      "projeto",
      "achados",
      "porSeveridade"
    ],
    "title": "SaidaRevisarProjeto",
    "type": "object"
  }
}
```

### Erro da ferramenta (`structuredContent` com `isError: true`)

```json
{
  "additionalProperties": false,
  "description": "`structuredContent` de um erro da ferramenta (`isError: true`).",
  "properties": {
    "erro": {
      "enum": [
        "nao_autenticado",
        "insufficient_scope",
        "rate_limited",
        "nao_encontrado",
        "projeto_nao_processavel",
        "entrada_invalida",
        "indisponivel"
      ],
      "title": "Erro",
      "type": "string"
    },
    "mensagem": {
      "title": "Mensagem",
      "type": "string"
    }
  },
  "required": [
    "erro",
    "mensagem"
  ],
  "title": "ErroMcp",
  "type": "object"
}
```

<!-- esquemas:fim -->

## Histórico
- 1.0.0 (2026-12-02): primeira versão (F5.5).
