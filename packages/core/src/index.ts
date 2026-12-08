// API pública do @esquadro/core (docs/05-c4/c4-codigo.md §3).
export const CORE_VERSION = "0.1.0";

export type * from "./tipos";
export { TIPOS_MODULO, CONFIG_PADRAO, ESPESSURA_FUNDO, FOLGA_FRENTE, ehTipoModulo } from "./modulo/tipos-modulo";
export { criarModulo, normalizarProjeto, proximoX, AMBIENTE_PADRAO, type ProjetoNormalizado } from "./modulo/fabrica";
export { validarModulo } from "./modulo/validar";
export { CATALOGO_BASE, TIPOS_ITEM } from "./catalogo/base";
export { buscarItem, precoChapa } from "./catalogo/precos";
export {
  normalizarItem, lerTabela, prepararImportacao, catalogoEfetivo, mesclarItem, paraNumero, tipoDoTexto, refDerivada, LIMITES_IMPORTACAO,
  itemParaCentavos, itemDeCentavos, itensParaBrutos, corHex,
  type ItemBruto, type RelatorioImportacao, type ResultadoNormalizacao, type LinhaTabela, type ItemCatalogoCentavos,
} from "./catalogo/importar";
export { canecos, qtdCanecos, DIAMETRO_CANECO } from "./pecas/furacao";
export { S32, MINIFIX } from "./pecas/montagem";
export { geometria, type Geometria } from "./pecas/geometria";
export { gerarPecas, overridesOrfaos } from "./pecas/gerador";
export {
  croquiDoModulo, croquiSvg, medidaCota,
  type Croqui, type VistaCroqui, type RetanguloCroqui, type FuroCroqui, type CotaCroqui, type Traco,
} from "./croqui/croqui";
export { calcularFerragens, FERRAGENS_AUTOMATICAS } from "./ferragens/calcular";
export type { PecaCorte, Colocacao, Chapa, Retangulo, ResultadoCorte, EstrategiaCorte } from "./corte/estrategia";
export { maxRectsBSSF, maxRectsBSSFLegado } from "./corte/maxrects-bssf";
export { retalhos, RETALHO_MINIMO } from "./corte/retalhos";
export { otimizadaV1, estrategiaPorNome, ESTRATEGIAS_CORTE, type NomeEstrategia } from "./corte/otimizada";
export { validarPlano } from "./corte/validador";
export { precoVenda, metrosDeFita, paraCentavos, ratearCentavos, IMPOSTO_MAXIMO, type ConfigPreco, type PrecoVenda } from "./orcamento/preco";
export {
  CARGA_USO, E_SUBSTRATO, K_DEF, RAZAO_ATENCAO, RAZAO_CRITICO, USOS, USO_PADRAO, ehUso, espessuraQueAtende, flechaPrateleira, nivelFlecha,
  rigidezDaChapa, usoDoModulo, validarEstrutura, vaoMaximo,
  type AvisoEstrutural, type EntradaFlecha, type NivelFlecha, type OrigemE, type UsoModulo,
} from "./estrutura/flecha";
export { consolidar, type ResultadoProjeto, type LinhaChapa, type LinhaFerragem, type GrupoCorte, type OpcoesConsolidar } from "./projeto/consolidar";
export { sha256Hex, jsonCanonico, hashCanonico } from "./util/hash";
export {
  congelarOrcamento, verificarOrcamento, hashOrcamento, FORMATO_ORCAMENTO,
  type SnapshotOrcamento, type ResultadoCongelamento, type LinhaChapaOrcamento, type LinhaFerragemOrcamento,
} from "./orcamento/congelar";
export { visaoDoCliente, type VisaoCliente, type EmpresaNaProposta } from "./orcamento/visao-cliente";
export {
  validarDocumento, contrasteComBranco, corComContraste, inspecionarImagem, logoDentroDosLimites,
  CONTRASTE_MINIMO, LOGO_MAX_BYTES, LOGO_MAX_LADO, type InfoImagem, type TipoImagem,
} from "./empresa/perfil";
export {
  IDS_PLANO, PLANOS_PADRAO, PLANO_CORTESIA, PLANO_TESTE, IDS_PLANO_ANTIGOS, planoDoIdGravado,
  DIA_MS, TESTE_DIAS, CARENCIA_DIAS, AVISO_TESTE_DIAS, AVISO_VENCIMENTO_DIAS, EXCLUSAO_ESPERA_MS, VALOR_MINIMO,
  planoEfetivo, avisoDaAssinatura, excluivel, exclusaoComAviso, exclusaoPrevista, NOME_CICLO, novaAssinatura, planoPorId, podeCrescer, limiteDoRecurso, verificarCrescimento,
  somarMeses, mesesDoCiclo, valorDoCiclo, creditar, validarPlanos,
  CUSTO_IA_DECIMOS, TIPOS_USO_IA, DESLOCAMENTO_BRASILIA_MS, mesDeReferenciaIa, inicioDoMesEmBrasilia, limiteIaDecimos,
  type TipoUsoIa, type MesIa, type PlanoId, type Ciclo, type Situacao, type Plano, type Assinatura, type Efetivo, type Aviso,
  type Recurso, type Crescimento,
} from "./assinatura/planos";
export {
  revisarProjeto, caixaDoModulo, LIMITES_REVISAO, TOLERANCIA_MM, APOIO_TAMPO_MM,
  type AchadoRevisao, type SeveridadeAchado, type CategoriaAchado, type OpcoesRevisao, type CaixaModulo,
} from "./revisao/revisar";
export {
  validarAresta, chaveAresta, arestasValidas, grafoDerivado, refsDoModulo, usoEfetivo, substitutos, cumpreExigencia,
  comprimentoCorredica, compararRef, TIPOS_ARESTA, CAMPOS_TROCA, LIMITES_COMPATIBILIDADE,
  type TipoAresta, type RequisitoFerragem, type NovaAresta, type Aresta, type CampoTroca, type Substituto, type TrocaSugerida,
  type ResultadoAresta, type GrafoDerivado, type FuroExigido, type UsoEfetivo, type ContextoSubstitutos,
} from "./compatibilidade/mapa";
export { layoutModulo, poseDaPeca, type Vec3, type LayoutPeca, type LayoutModulo } from "./ar/layout";
export {
  cenaAr, caixaDoModuloAr, LIMITE_MODULOS_AR, INDICES_CAIXA, COR_SEM_ITEM, COR_PE, COR_PUXADOR,
  type CenaAr, type MalhaAr, type MaterialAr, type CaixaAr, type EntradaAr, type OpcoesAr, type TipoMalhaAr,
  type CodigoErroAr, type ResultadoCenaAr,
} from "./ar/cena-ar";
export { escreverGlb } from "./ar/glb";
export { escreverUsdz, escreverUsda, NOME_ARQUIVO_USDZ } from "./ar/usdz";
export { homografia, aplicarHomografia, type Ponto2 } from "./foto/homografia";
export { inverter3x3, type Mat3 } from "./foto/matriz";
export {
  projetar, toqueParaChao, cameraParaThree, centroDaCamera, alturaDaCamera, profundidade, campoHorizontalGraus,
  type CameraFoto, type CameraThree,
} from "./foto/camera";
export {
  calibrarFoto, MEDIDA_FOTO_MIN_MM, MEDIDA_FOTO_MAX_MM, FOTO_DISTANCIA_MIN_PX, CAMPO_HORIZONTAL_MIN_GRAUS, CAMPO_HORIZONTAL_MAX_GRAUS,
  ERRO_IMPRECISO_FRACAO,
  type ImagemFoto, type MedidasFoto, type CodigoErroFoto, type CalibracaoFoto, type ResultadoCalibracaoFoto,
} from "./foto/calibrar";
