"""Nomes do catálogo base (`CATALOGO_BASE` em packages/core/src/catalogo/base.ts), para o `obter_projeto` do MCP.

O projeto salvo guarda só as referências (`mat`, `hinge`…). O catálogo efetivo é o da empresa por cima do base
(`catalogoEfetivo` do core): a ferramenta lê os itens da empresa no projeto-svc e usa esta tabela para o resto. Um teste
compara esta tabela com o arquivo do core, para as duas nunca divergirem.
"""

from __future__ import annotations

from types import MappingProxyType

NOMES_BASE = MappingProxyType(
    {
        "DTX-BRD": "MDF Branco Diamante",
        "DTX-HAN": "MDF Carvalho Hanover",
        "DTX-FRP": "MDF Freijó Puro",
        "DTX-CSG": "MDF Cinza Sagrado",
        "DTX-PTX": "MDF Preto Texturizado",
        "ARC-BSP": "MDF Branco Supremo",
        "ARC-GIA": "MDF Gianduia",
        "ARC-NOG": "MDF Nogueira",
        "GUA-BNV": "MDF Branco Neve",
        "GUA-LOU": "MDF Louro Freijó",
        "BER-AZP": "MDF Azul Petróleo",
        "BER-VSL": "MDF Verde Sálvia",
        "GEN-MDF6-BR": "MDF Branco 6 mm (fundo)",
        "GEN-HDF3-BR": "HDF Branco 3 mm (fundo)",
        "BLM-71B3550": "Dobradiça Clip top Blumotion 110° reta",
        "HTT-8645I": "Dobradiça Sensys 8645i 110° com amortecedor",
        "FGV-DOB35-AMT": "Dobradiça caneco 35 mm com amortecedor",
        "BLM-TBX-ANT": "Gaveta Tandembox antaro (par + laterais)",
        "BLM-MOV-40": "Corrediça oculta Movento 40 kg (par)",
        "HTT-ATIRA": "Gaveta InnoTech Atira (par)",
        "FGV-TEL-45": "Corrediça telescópica 45 kg (par)",
        "HAF-PERF-160": "Puxador perfil alumínio 160 mm",
        "HAF-BOT-ESC": "Puxador botão preto fosco",
        "GEN-CAVA": "Puxador cava usinada (sem peça)",
        "GEN-PE-100": "Pé regulável 100 mm",
        "GEN-SUP-PRAT": "Suporte de prateleira 5 mm",
        "HAF-MINIFIX": "Minifix 15 mm com pino",
    }
)
