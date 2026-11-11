export type { Comando, CamposModulo, EntradaLog, ProjetoEditor, ResultadoAplicacao } from "./tipos";
export { CAMPOS_REMOVIVEIS } from "./tipos";
export { aplicar, type OpcoesAplicar } from "./comandos";
export { criarHistorico, executar, desfazer, refazer, reproduzir, type Historico, type ResultadoExecucao } from "./historico";
export { CHAVES_PROTOTIPO, importarDoPrototipo, importarArquivo, exportarArquivo, type ImportacaoPrototipo, type ResultadoImportacaoArquivo } from "./importacao";
