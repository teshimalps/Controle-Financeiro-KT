// Copia para functions/ os arquivos que o app e o WhatsApp usam em comum (a fonte continua em src/).
// Roda sozinho antes de "firebase deploy --only functions" (veja firebase.json).
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
for (const f of ["oraBase.js", "lerLocal.js", "util.js"]) copyFileSync(join(aqui, "..", "src", f), join(aqui, f));
console.log("Arquivos compartilhados copiados para functions/");
