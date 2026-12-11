// Configuração comum dos scripts de validação (validate-e2e.mjs e validate-pipeline.mjs).
// Tudo é relativo ao repositório ou vem de variáveis de ambiente; nada depende da máquina de alguém.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// Raiz do repositório (frontend/scripts -> raiz).
export const REPO_ROOT = resolve(HERE, "..", "..");

// Navegador usado pelo playwright-core: BROWSER_PATH, ou o Edge no caminho padrão do sistema.
const DEFAULT_BROWSER = {
  win32: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  darwin: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  linux: "/usr/bin/microsoft-edge",
}[process.platform];
export const BROWSER_PATH = process.env.BROWSER_PATH || DEFAULT_BROWSER;

// O app React fica em /globo/ (a raiz "/" é a landing). Rode `npm run dev` antes.
export const APP_URL = process.env.APP_URL || "http://127.0.0.1:5175/globo/";

// Capturas de tela vão para outputs/ (ignorado pelo git).
export const CAPTURES_DIR = resolve(REPO_ROOT, "outputs", "capturas_front");
mkdirSync(CAPTURES_DIR, { recursive: true });
