// Desenho do "móvel na foto" (F7.3b, SPEC-008 R21–R23): o three.js desenha as malhas da `cenaAr` com a câmera estimada
// (`cameraParaThree`), num canvas transparente do tamanho da foto. A foto fica por baixo, num <img> do mesmo tamanho;
// o móvel fica sempre na frente (sem oclusão). Este módulo importa o three.js e só é carregado quando o diálogo abre.
import {
  AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, HemisphereLight, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, SRGBColorSpace, Scene, WebGLRenderer,
} from "three";
import { INDICES_CAIXA, type CameraThree, type CenaAr } from "@esquadro/core";
import { aplicarPose, pegadaNoChao, type PoseMovel } from "./movel-na-foto";

export interface EntradaComposicao {
  cena: CenaAr;
  camera: CameraThree;
  /** Tamanho da foto preparada, em px: o canvas e a imagem final têm esse tamanho. */
  largura: number;
  altura: number;
}

export interface Composicao {
  /** Posiciona o móvel (e a sombra) e redesenha no próximo quadro. */
  definirPose(pose: PoseMovel): void;
  /** PNG do tamanho da foto: a foto, o móvel e, no canto, as `linhas` de texto (R23). `null` se o navegador não conseguiu. */
  gerarPng(foto: CanvasImageSource & { decode?: () => Promise<void> }, linhas: readonly string[]): Promise<Blob | null>;
  destruir(): void;
}

export type CriarComposicao = (canvas: HTMLCanvasElement, entrada: EntradaComposicao) => Composicao;

/** Sem mapa de ambiente, metal puro fica escuro demais: limita o brilho metálico dos puxadores. */
const METALICO_MAX = 0.35;
/** A sombra de contato passa um pouco da pegada do móvel (m). */
const FOLGA_SOMBRA_M = 0.12;
const ALTURA_SOMBRA_M = 0.002;

/** Textura da sombra: preto com gradiente radial, do centro opaco à borda transparente. */
function texturaSombra(): CanvasTexture {
  const lado = 128;
  const c = document.createElement("canvas");
  c.width = c.height = lado;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(lado / 2, lado / 2, lado * 0.1, lado / 2, lado / 2, lado / 2);
    g.addColorStop(0, "rgba(0,0,0,0.75)");
    g.addColorStop(0.55, "rgba(0,0,0,0.45)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, lado, lado);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export const criarComposicao: CriarComposicao = (canvas, entrada) => {
  const { cena, camera: cam, largura, altura } = entrada;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(largura, altura, false);   // o tamanho do desenho é o da foto; o CSS escala a caixa
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(cam.fovVerticalGraus, cam.aspecto, 0.05, 1000);
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  camera.matrixWorld.fromArray(cam.matrizMundoColunas);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  camera.updateProjectionMatrix();

  // Luz de quem fotografa: ambiente suave, céu/chão e um sol vindo de cima, do lado da câmera (o lado que a foto mostra).
  scene.add(new AmbientLight(0xffffff, 1.1));
  scene.add(new HemisphereLight(0xffffff, 0x9a9690, 1.0));
  const sol = new DirectionalLight(0xffffff, 1.7);
  scene.add(sol, sol.target);

  const geometrias: BufferGeometry[] = [];
  const materiais: (MeshStandardMaterial | MeshBasicMaterial)[] = [];
  const mats = cena.materiais.map((m) => {
    const x = new MeshStandardMaterial({ color: new Color(m.cor), metalness: Math.min(m.metalico, METALICO_MAX), roughness: m.rugosidade });
    materiais.push(x);
    return x;
  });
  const indices = Uint16Array.from(INDICES_CAIXA);
  const malhas = cena.malhas.map((m) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(m.posicoes), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(m.normais), 3));
    g.setIndex(new BufferAttribute(indices, 1));
    geometrias.push(g);
    const mesh = new Mesh(g, mats[m.material] ?? mats[0]);
    mesh.frustumCulled = false;   // as posições mudam a cada arraste; o recorte não vale o custo
    scene.add(mesh);
    return { mesh, g, original: m };
  });

  // Sombra de contato: plano no chão, sob a pegada do móvel, com gradiente radial transparente.
  const pegada = pegadaNoChao(cena.malhas);
  let sombra: Mesh | null = null;
  let texSombra: CanvasTexture | null = null;
  if (pegada) {
    texSombra = texturaSombra();
    const mat = new MeshBasicMaterial({ map: texSombra, transparent: true, depthWrite: false, side: DoubleSide });
    materiais.push(mat);
    const w = pegada.maxX - pegada.minX + 2 * FOLGA_SOMBRA_M;
    const d = pegada.maxZ - pegada.minZ + 2 * FOLGA_SOMBRA_M;
    const g = new PlaneGeometry(w, d);
    geometrias.push(g);
    sombra = new Mesh(g, mat);
    sombra.rotation.order = "YXZ";
    sombra.renderOrder = -1;
    sombra.userData["centro"] = [(pegada.minX + pegada.maxX) / 2, (pegada.minZ + pegada.maxZ) / 2];
    scene.add(sombra);
  }

  let pose: PoseMovel = { xMm: 0, zMm: 0, giroGraus: 0 };
  let quadro = 0;
  let destruida = false;

  const desenhar = () => { if (!destruida) renderer.render(scene, camera); };

  function posicionar() {
    for (const { g, original } of malhas) {
      const r = aplicarPose(original, pose);
      (g.getAttribute("position") as BufferAttribute).set(r.posicoes).needsUpdate = true;
      (g.getAttribute("normal") as BufferAttribute).set(r.normais).needsUpdate = true;
    }
    if (sombra) {
      // O centro da pegada gira junto com o móvel (a sombra é um plano girado em Y no mesmo ponto).
      const [cx, cz] = sombra.userData["centro"] as [number, number];
      const rad = (pose.giroGraus * Math.PI) / 180;
      sombra.position.set(pose.xMm / 1000 + cx * Math.cos(rad) + cz * Math.sin(rad), ALTURA_SOMBRA_M, pose.zMm / 1000 - cx * Math.sin(rad) + cz * Math.cos(rad));
      sombra.rotation.set(-Math.PI / 2, rad, 0);   // ordem YXZ: deita o plano e gira em Y como o móvel
    }
    sol.position.set(cam.posicaoM[0] + 1.5, cam.posicaoM[1] + 4, cam.posicaoM[2]);
    sol.target.position.set(pose.xMm / 1000, 0, pose.zMm / 1000);
    sol.target.updateMatrixWorld();
  }

  return {
    definirPose(nova) {
      pose = nova;
      posicionar();
      if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; desenhar(); });
    },

    async gerarPng(foto, linhas) {
      if (destruida) return null;
      try { await foto.decode?.(); } catch { /* o desenho segue com o que o navegador já tiver */ }
      desenhar();   // preserveDrawingBuffer: o quadro que está na tela é o que vai para o arquivo
      const saida = document.createElement("canvas");
      saida.width = largura;
      saida.height = altura;
      const ctx = saida.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(foto, 0, 0, largura, altura);
      ctx.drawImage(canvas, 0, 0, largura, altura);
      escreverCanto(ctx, linhas, largura, altura);
      return new Promise<Blob | null>((resolve) => saida.toBlob((b) => resolve(b), "image/png"));
    },

    destruir() {
      destruida = true;
      if (quadro) cancelAnimationFrame(quadro);
      for (const g of geometrias) g.dispose();
      for (const m of materiais) m.dispose();
      texSombra?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
};

/** Texto no canto inferior esquerdo, sobre uma faixa translúcida (legível sobre qualquer foto). */
function escreverCanto(ctx: CanvasRenderingContext2D, linhas: readonly string[], largura: number, altura: number) {
  if (!linhas.length) return;
  const corpo = Math.max(14, Math.round(largura / 60));
  const margem = Math.round(corpo * 0.7);
  const entre = Math.round(corpo * 0.35);
  ctx.font = `600 ${corpo}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = "top";
  const maior = Math.max(...linhas.map((l) => ctx.measureText(l).width));
  const caixaL = Math.min(largura, maior + 2 * margem);
  const caixaA = linhas.length * corpo + (linhas.length - 1) * entre + 2 * margem;
  const x = 0;
  const y = altura - caixaA;
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(x, y, caixaL, caixaA);
  ctx.fillStyle = "#ffffff";
  linhas.forEach((l, i) => ctx.fillText(l, x + margem, y + margem + i * (corpo + entre), largura - 2 * margem));
}
