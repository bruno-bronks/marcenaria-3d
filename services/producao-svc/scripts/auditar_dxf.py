"""Audita os DXF gerados (T-SPEC-005-02): abre no ezdxf, roda audit() e confere unidades e camadas."""
import sys
import ezdxf

ESPERADAS = {"CHAPA", "CORTE", "FURO", "RASGO", "TEXTO"}
falhou = False
for caminho in sys.argv[1:]:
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
