"""Audita os DXF gerados (T-SPEC-005-02 e 07): abre no ezdxf, roda audit() e confere unidades e camadas.
Uso: auditar_dxf.py <plano.dxf>...   ou   auditar_dxf.py --pecas <peca.dxf>...  (DXF por peça)"""
import sys
import ezdxf

args = sys.argv[1:]
pecas = bool(args) and args[0] == "--pecas"
if pecas:
    args = args[1:]
ESPERADAS = {"CONTORNO", "TEXTO"} if pecas else {"CHAPA", "CORTE", "FURO", "RASGO", "TEXTO"}
falhou = not args
for caminho in args:
    doc = ezdxf.readfile(caminho)
    auditor = doc.audit()
    camadas = {c.dxf.name for c in doc.layers}
    usadas = {e.dxf.layer for e in doc.modelspace()}
    print(f"{caminho}: versão {doc.dxfversion}, $INSUNITS={doc.header.get('$INSUNITS')}, "
          f"{len(doc.modelspace())} entidades, erros={len(auditor.errors)}, correções={len(auditor.fixes)}")
    for e in auditor.errors:
        print("  ERRO:", e.message)
    if auditor.has_errors or doc.header.get("$INSUNITS") != 4 or not ESPERADAS <= camadas or not usadas <= camadas:
        falhou = True
        print("  FALHOU: camadas declaradas", sorted(camadas), "usadas", sorted(usadas))
sys.exit(1 if falhou else 0)
