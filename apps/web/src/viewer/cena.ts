// Cena Three.js do editor. Só desenha: a geometria vem de layout.ts (puro e testado).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buscarItem, gerarPecas, type ItemCatalogo, type Modulo } from "@esquadro/core";
import type { ProjetoEditor } from "@esquadro/editor-estado";
import { layoutModulo, poseDaPeca, type LayoutPeca } from "./layout";
import { ControleArraste, type ModuloArrastavel } from "./arrastar";

export type Vista = "3d" | "frente" | "planta";
export interface OpcoesCena {
  aoSelecionar: (moduloId: string | null, pecaKey: string | null) => void;
  /** Arrastar no piso terminou: grava UMA alteração (um passo de desfazer). Sem ela, arrastar fica desligado. */
  aoMover?: (moduloId: string, x: number, z: number) => void;
}

const cssVar = (nome: string, padrao: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || padrao;

/** Textura procedural de madeira (veio vertical), uma por cor — Flyweight. */
function texturaMadeira(cor: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = cor; g.fillRect(0, 0, c.width, c.height);
  let semente = [...cor].reduce((a, ch) => a + ch.charCodeAt(0), 7);
  const aleatorio = () => ((semente = (semente * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 70; i++) {
    const x = aleatorio() * c.width, larg = 1 + aleatorio() * 3;
    g.strokeStyle = `rgba(40,25,10,${0.05 + aleatorio() * 0.12})`;
    g.lineWidth = larg; g.beginPath(); g.moveTo(x, 0);
    for (let y = 0; y <= c.height; y += 32) g.lineTo(x + Math.sin(y / 60 + i) * 6, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Holder { obj: THREE.Object3D; peca: LayoutPeca }

export class Cena {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
  private controls: OrbitControls;
  private sala = new THREE.Group();
  private modulos = new THREE.Group();
  private cotas = new THREE.Group();
  private holders: Holder[] = [];
  private grupos = new Map<string, THREE.Group>();
  private selecao: THREE.Box3Helper | null = null;
  private materiais = new Map<string, THREE.Material>();
  private texturas = new Map<string, THREE.CanvasTexture>();
  private pickables: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private projeto: ProjetoEditor | null = null;
  private catalogo: readonly ItemCatalogo[] = [];
  private explodir = 0;
  private abertura = 0;
  private aberturaAlvo = 0;
  private mostrarParedes = true;
  private mostrarCotas = true;
  private moduloSelecionado: string | null = null;
  private pedido = 0;
  private obs: ResizeObserver;
  private apontado: { x: number; y: number } | null = null;
  private arraste = new ControleArraste();
  private planoArraste = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(private canvas: HTMLCanvasElement, private opts: OpcoesCena) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => this.pedirQuadro());

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f8c, 1.1));
    const sol = new THREE.DirectionalLight(0xffffff, 1.6);
    sol.position.set(3, 5, 4); sol.castShadow = true; sol.shadow.mapSize.set(2048, 2048);
    Object.assign(sol.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
    this.scene.add(sol, this.sala, this.modulos, this.cotas);
    this.atualizarTema();

    // Captura: dispara ANTES do pointerdown dos OrbitControls, para desligar a órbita quando o gesto é um arraste.
    canvas.addEventListener("pointerdown", (e) => this.aoPressionar(e), { capture: true });
    canvas.addEventListener("pointermove", (e) => this.aoMoverPonteiro(e));
    canvas.addEventListener("pointerup", (e) => this.aoSoltar(e));
    canvas.addEventListener("pointercancel", () => this.cancelarArraste());
    window.addEventListener("keydown", this.aoTeclar);
    this.obs = new ResizeObserver(() => this.redimensionar());
    this.obs.observe(canvas.parentElement ?? canvas);
    this.redimensionar();
  }

  // ---------- API ----------
  atualizar(projeto: ProjetoEditor, catalogo: readonly ItemCatalogo[]) {
    const salaMudou = !this.projeto || JSON.stringify(this.projeto.room) !== JSON.stringify(projeto.room);
    this.projeto = projeto; this.catalogo = catalogo;
    this.construirSala();
    this.construirModulos();
    if (salaMudou) this.definirVista("3d");
    this.pedirQuadro();
  }
  selecionar(moduloId: string | null) { this.moduloSelecionado = moduloId; this.marcarSelecao(); this.construirCotas(); this.pedirQuadro(); }
  definirExplodir(k: number) { this.explodir = k; this.aplicarPoses(); this.pedirQuadro(); }
  definirAbertura(aberto: boolean) { this.aberturaAlvo = aberto ? 1 : 0; this.pedirQuadro(); }
  definirParedes(v: boolean) { this.mostrarParedes = v; this.construirSala(); this.pedirQuadro(); }
  definirCotas(v: boolean) { this.mostrarCotas = v; this.construirCotas(); this.pedirQuadro(); }
  atualizarTema() { this.scene.background = new THREE.Color(cssVar("--stage", "#DDE2DF")); this.pedirQuadro(); }

  definirVista(v: Vista) {
    const r = this.projeto?.room ?? { w: 3400, d: 2600, h: 2650 };
    const W = r.w / 1000, D = r.d / 1000, H = r.h / 1000;
    this.controls.target.set(W / 2, 1.0, 0.4);
    if (v === "frente") this.camera.position.set(W / 2, 1.2, Math.max(W, H) * 1.25 + 1);
    else if (v === "planta") { this.controls.target.set(W / 2, 0, D / 2); this.camera.position.set(W / 2, Math.max(W, D) * 1.6 + 1, D / 2 + 0.01); }
    else this.camera.position.set(W * 0.95 + 0.8, 2.3, Math.max(W, D) * 1.2 + 0.6);
    this.controls.maxPolarAngle = v === "planta" ? Math.PI * 0.5 : Math.PI * 0.495;
    this.controls.update();
    this.pedirQuadro();
  }

  /** PNG da vista atual (para a proposta, na F2.5). */
  capturar(): string { this.renderer.render(this.scene, this.camera); return this.canvas.toDataURL("image/png"); }

  destruir() {
    cancelAnimationFrame(this.pedido); this.obs.disconnect(); this.controls.dispose();
    window.removeEventListener("keydown", this.aoTeclar);
    this.limpar(this.sala); this.limpar(this.modulos); this.limpar(this.cotas);
    this.materiais.forEach((m) => m.dispose()); this.texturas.forEach((t) => t.dispose());
    this.renderer.dispose();
  }

  // ---------- construção ----------
  private material(ref: string): THREE.Material {
    const existente = this.materiais.get(ref);
    if (existente) return existente;
    const it = buscarItem(this.catalogo, ref);
    const cor = it?.cor ?? "#cccccc";
    const madeira = it?.tex === "madeira";
    let map: THREE.CanvasTexture | undefined;
    if (madeira) { map = this.texturas.get(cor) ?? texturaMadeira(cor); this.texturas.set(cor, map); }
    const m = new THREE.MeshStandardMaterial({ color: madeira ? 0xffffff : cor, map, roughness: madeira ? 0.72 : 0.55, metalness: 0 });
    this.materiais.set(ref, m);
    return m;
  }

  private limpar(g: THREE.Group) {
    g.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    g.clear();
  }

  private construirSala() {
    this.limpar(this.sala);
    if (!this.projeto) return;
    const r = this.projeto.room, W = r.w / 1000, D = r.d / 1000, H = r.h / 1000;
    const corPiso = { madeira: "#A78462", cimento: "#9A9C98", claro: "#D9D7D1" }[r.floor as "madeira"] ?? "#A78462";
    const piso = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: corPiso, roughness: 0.9 }));
    piso.rotation.x = -Math.PI / 2; piso.position.set(W / 2, 0, D / 2); piso.receiveShadow = true;
    this.sala.add(piso);
    if (this.mostrarParedes) {
      const parede = (w: number, cor: string) => new THREE.Mesh(new THREE.PlaneGeometry(w, H), new THREE.MeshStandardMaterial({ color: cor, roughness: 0.95 }));
      const fundo = parede(W, "#EEEDEA"); fundo.position.set(W / 2, H / 2, 0); fundo.receiveShadow = true;
      const esq = parede(D, "#E4E3DF"); esq.rotation.y = Math.PI / 2; esq.position.set(0, H / 2, D / 2); esq.receiveShadow = true;
      this.sala.add(fundo, esq);
      if (r.wallR) { const dir = parede(D, "#E4E3DF"); dir.rotation.y = -Math.PI / 2; dir.position.set(W, H / 2, D / 2); this.sala.add(dir); }
    }
    const grade = new THREE.GridHelper(Math.max(W, D) * 2, Math.round((Math.max(W, D) * 2) / 0.1), 0x000000, 0x000000);
    (grade.material as THREE.Material).opacity = 0.05; (grade.material as THREE.Material).transparent = true;
    grade.position.set(W / 2, 0.001, D / 2);
    this.sala.add(grade);
  }

  private construirModulos() {
    this.limpar(this.modulos);
    this.holders = []; this.pickables = []; this.grupos.clear();
    const arestas = new THREE.LineBasicMaterial({ color: 0x1c2628, transparent: true, opacity: 0.22 });
    for (const m of this.projeto?.modules ?? []) {
      const L = layoutModulo(m, gerarPecas(m));
      const g = new THREE.Group();
      g.position.set(...L.posicao); g.rotation.y = L.rotY; g.userData.moduloId = m.id;
      for (const p of L.pecas) {
        const geo = new THREE.BoxGeometry(...p.tamanho);
        const malha = new THREE.Mesh(geo, this.material(p.mat));
        malha.castShadow = true; malha.receiveShadow = true;
        malha.userData = { moduloId: m.id, pecaKey: p.key };
        malha.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), arestas));
        if (p.puxador && m.handle !== "GEN-CAVA") malha.add(this.puxador(m, p));
        let holder: THREE.Object3D = malha;
        if (p.porta) { const pivo = new THREE.Group(); malha.position.set(...p.deslocamentoMalha); pivo.add(malha); holder = pivo; }
        g.add(holder);
        this.holders.push({ obj: holder, peca: p });
        this.pickables.push(malha);
      }
      const matPe = new THREE.MeshStandardMaterial({ color: "#2b2b2b", roughness: 0.6 });
      for (const pe of L.pes) {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, L.alturaPe, 14), matPe);
        c.position.set(...pe); c.castShadow = true; g.add(c);
      }
      this.modulos.add(g);
      this.grupos.set(m.id, g);
    }
    this.aplicarPoses();
    this.marcarSelecao();
    this.construirCotas();
  }

  private puxador(m: Modulo, p: LayoutPeca): THREE.Mesh {
    const it = buscarItem(this.catalogo, m.handle);
    const botao = /bot/i.test(it?.nome ?? "");
    const geo = botao ? new THREE.CylinderGeometry(0.012, 0.012, 0.022, 20) : new THREE.BoxGeometry(0.16, 0.012, 0.022);
    const malha = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: it?.cor ?? "#c9cccf", metalness: 0.7, roughness: 0.35 }));
    malha.castShadow = true;
    const [sx, sy, sz] = p.tamanho;
    if (botao) malha.rotation.x = Math.PI / 2;
    if (p.porta) {
      if (!botao) malha.rotation.z = Math.PI / 2;
      malha.position.set(p.porta.esquerda ? sx / 2 - 0.04 : -sx / 2 + 0.04, m.y > 1000 ? -sy / 2 + 0.06 : sy / 2 - 0.06, sz / 2 + 0.011);
    } else malha.position.set(0, sy / 2 - 0.035, sz / 2 + 0.011);
    return malha;
  }

  private aplicarPoses() {
    for (const { obj, peca } of this.holders) {
      const pose = poseDaPeca(peca, this.explodir, this.abertura);
      obj.position.set(...pose.posicao);
      obj.rotation.y = pose.rotY;
    }
  }

  private marcarSelecao() {
    if (this.selecao) { this.scene.remove(this.selecao); this.selecao = null; }
    const g = this.moduloSelecionado ? this.grupos.get(this.moduloSelecionado) : undefined;
    if (!g) return;
    this.selecao = new THREE.Box3Helper(new THREE.Box3().setFromObject(g), new THREE.Color(cssVar("--pencil", "#F2B705")));
    this.scene.add(this.selecao);
  }

  /** Cotas do módulo selecionado: largura, altura e profundidade em mm. */
  private construirCotas() {
    this.limpar(this.cotas);
    const m = this.projeto?.modules.find((x) => x.id === this.moduloSelecionado);
    const g = m && this.grupos.get(m.id);
    if (!this.mostrarCotas || !m || !g) return;
    const caixa = new THREE.Box3().setFromObject(g);
    const { min, max } = caixa;
    const rotulo = (texto: string, pos: THREE.Vector3) => {
      const c = document.createElement("canvas"); c.width = 256; c.height = 64;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "rgba(255,255,255,.92)"; ctx.fillRect(0, 8, 256, 48);
      ctx.fillStyle = "#1C2628"; ctx.font = "600 34px 'Barlow Condensed', sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(texto, 128, 33);
      const tex = new THREE.CanvasTexture(c);
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      s.scale.set(0.44, 0.11, 1); s.position.copy(pos); s.renderOrder = 10;
      this.cotas.add(s);
    };
    rotulo(`${m.w} mm`, new THREE.Vector3((min.x + max.x) / 2, max.y + 0.08, max.z));
    rotulo(`${m.h} mm`, new THREE.Vector3(max.x + 0.12, (min.y + max.y) / 2, max.z));
    rotulo(`${m.d} mm`, new THREE.Vector3(max.x + 0.12, min.y + 0.05, (min.z + max.z) / 2));
  }

  // ---------- interação e quadro ----------
  private apontar(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
  }

  private acertar(e: PointerEvent): { moduloId?: string; pecaKey?: string } | undefined {
    this.apontar(e);
    return this.raycaster.intersectObjects(this.pickables, false)[0]?.object.userData as { moduloId?: string; pecaKey?: string } | undefined;
  }

  /** Ponto (mm) no plano horizontal da base do módulo arrastado — o módulo acompanha o cursor mesmo se for aéreo. */
  private pontoNoPlano(e: PointerEvent): { x: number; z: number } | null {
    this.apontar(e);
    const p = this.raycaster.ray.intersectPlane(this.planoArraste, new THREE.Vector3());
    return p ? { x: p.x * 1000, z: p.z * 1000 } : null;
  }

  private posicionarGrupo(m: ModuloArrastavel, x: number, z: number) {
    const g = this.grupos.get(m.id);
    if (!g) return;
    g.position.x = (x + m.w / 2) / 1000;
    g.position.z = (z + m.d / 2) / 1000;
    this.marcarSelecao(); this.construirCotas(); this.pedirQuadro();
  }

  private aoPressionar(e: PointerEvent) {
    this.apontado = { x: e.clientX, y: e.clientY };
    // Só arrasta o módulo JÁ selecionado, com o botão principal: clicar seleciona; arrastar o vazio gira a câmera.
    if (e.button !== 0 || !this.opts.aoMover || !this.moduloSelecionado || !this.projeto) return;
    if (this.acertar(e)?.moduloId !== this.moduloSelecionado) return;
    const m = this.projeto.modules.find((x) => x.id === this.moduloSelecionado);
    if (!m) return;
    this.planoArraste.constant = -m.y / 1000;
    const ancora = this.pontoNoPlano(e);
    if (!ancora) return;
    this.arraste.iniciar({ id: m.id, x: m.x, z: m.z, w: m.w, d: m.d, rot: m.rot }, ancora);
    this.controls.enabled = false;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.canvas.style.cursor = "grabbing";
  }

  private aoMoverPonteiro(e: PointerEvent) {
    const m = this.arraste.modulo;
    if (!m || !this.projeto) return;
    const p = this.pontoNoPlano(e);
    const pos = p && this.arraste.mover(p, this.projeto.room);
    if (pos) this.posicionarGrupo(m, pos.x, pos.z);
  }

  private aoTeclar = (e: KeyboardEvent) => { if (e.key === "Escape" && this.arraste.arrastando) { e.stopPropagation(); this.cancelarArraste(); } };

  private encerrarArraste() {
    this.controls.enabled = true;
    this.canvas.style.cursor = "";
    this.apontado = null;
  }

  private cancelarArraste() {
    const m = this.arraste.cancelar();
    if (!m) return;
    this.posicionarGrupo(m, m.x, m.z);
    this.encerrarArraste();
  }

  private aoSoltar(e: PointerEvent) {
    if (this.arraste.arrastando) {
      const r = this.arraste.terminar();
      this.encerrarArraste();
      if (r) this.opts.aoMover?.(r.id, r.x, r.z);   // um comando só → um Ctrl+Z desfaz o arraste inteiro
      return;
    }
    if (!this.apontado || Math.hypot(e.clientX - this.apontado.x, e.clientY - this.apontado.y) > 4) return; // foi arraste de órbita
    const u = this.acertar(e);
    this.opts.aoSelecionar(u?.moduloId ?? null, u?.pecaKey ?? null);
  }

  private redimensionar() {
    const pai = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(1, pai.clientWidth), h = Math.max(1, pai.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Palco mais alto que largo (celular em pé): abre o ângulo para o ambiente caber na largura. A câmera não sai do lugar.
    const abertura = Math.min(1.5, Math.max(1, 0.8 / this.camera.aspect));
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(22.5)) * abertura));
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);   // mudar o tamanho apaga o canvas: desenha já, sem um quadro em branco
    this.pedirQuadro();
  }

  private pedirQuadro() {
    if (this.pedido) return;
    this.pedido = requestAnimationFrame(() => {
      this.pedido = 0;
      const animando = Math.abs(this.abertura - this.aberturaAlvo) > 0.001;
      if (animando) { this.abertura += (this.aberturaAlvo - this.abertura) * 0.18; this.aplicarPoses(); this.marcarSelecao(); }
      const amortecendo = this.controls.update();
      this.renderer.render(this.scene, this.camera);
      if (animando || amortecendo) this.pedirQuadro();
    });
  }
}
