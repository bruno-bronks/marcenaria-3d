// Entrada própria da página pública /cadastro (F3.4c): fora do bundle do editor, com a CSP própria do nginx.
import { mount } from "svelte";
import PaginaCadastro from "./ui/PaginaCadastro.svelte";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-700.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "./prototipo.css";

mount(PaginaCadastro, { target: document.getElementById("app")! });
