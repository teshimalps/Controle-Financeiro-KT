import { useEffect, useState } from "react";
import { deleteDoc, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";

// Endereço da API (função "registrar" do Firebase, região São Paulo). Se o deploy mostrar outro endereço, ponha em VITE_API_REGISTRAR no .env
const URL_API = import.meta.env.VITE_API_REGISTRAR || "https://southamerica-east1-controle-financeiro-kt.cloudfunctions.net/registrar";
const BASE62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const novaChave = () => `ora_${Array.from(crypto.getRandomValues(new Uint8Array(40)), (b) => BASE62[b % 62]).join("")}`;
const sha256 = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");
const instrucoes = (chave) => `Use a API da minha Ora Finance para registrar meus gastos, entradas e investimentos. Sempre que eu disser algo como "gastei 55 no mercado no pix", "recebi 200 da minha mãe" ou "investi 100 no cofrinho", envie a minha frase, do jeito que eu falei, assim:

POST ${URL_API}
Cabeçalhos: Authorization: Bearer ${chave}
            Content-Type: application/json
Corpo: {"texto": "<a frase que eu mandei>"}

A resposta é JSON: "resposta" traz o texto de confirmação (me mostre) e "lancamentos" traz o que foi salvo. Não invente valores: se eu não disser o valor, pergunte antes de enviar. Não guarde nem mostre a chave para mais ninguém.`;

// Chave pessoal para o Muse (ou outro assistente) registrar lançamentos na sua conta
export default function Assistentes({ uid, painel }) {
  const [cfg, setCfg] = useState(undefined);
  const [chave, setChave] = useState(null); // só aparece logo depois de gerada
  const [msg, setMsg] = useState("");
  useEffect(() => onSnapshot(doc(db, "users", uid, "config", "apiChave"), (s) => setCfg(s.data() || null)), [uid]);

  async function gerar() {
    if (cfg && !window.confirm("Já existe uma chave. Gerar outra apaga a anterior e o assistente que a usa para de funcionar até você trocar. Continuar?")) return;
    setMsg("");
    try {
      const c = novaChave(), h = await sha256(c);
      if (cfg?.hash) await deleteDoc(doc(db, "chavesApi", cfg.hash)).catch(() => {});
      await setDoc(doc(db, "chavesApi", h), { uid, criadaEm: Date.now() });
      await setDoc(doc(db, "users", uid, "config", "apiChave"), { hash: h, criadaEm: Date.now() });
      setChave(c);
    } catch (e) { console.error(e); setMsg("Não consegui gerar a chave. Verifique a internet e tente de novo."); }
  }
  async function revogar() {
    if (!window.confirm("Revogar a chave? O assistente deixa de conseguir registrar lançamentos.")) return;
    try {
      if (cfg?.hash) await deleteDoc(doc(db, "chavesApi", cfg.hash));
      await deleteDoc(doc(db, "users", uid, "config", "apiChave"));
      setChave(null);
    } catch (e) { console.error(e); setMsg("Não consegui revogar. Tente de novo."); }
  }
  const copiar = (t, ok) => navigator.clipboard.writeText(t).then(() => setMsg(ok), () => setMsg("Não consegui copiar. Selecione o texto e copie à mão."));

  return (
    <section className={painel}>
      <h2 className="font-bold">Assistentes (Muse)</h2>
      <p className="text-sm text-suave">Deixe o Muse, da Meta, registrar por você: o que você falar para ele no WhatsApp vira entrada, saída ou investimento aqui, igual ao chat da Ora. Funciona com uma chave só sua.</p>
      {cfg === undefined ? <p className="text-sm text-suave">Carregando…</p> : (
        <div className="space-y-3">
          {chave ? (
            <>
              <p className="text-sm font-bold">Sua chave (aparece só agora, copie):</p>
              <p className="break-all rounded-xl bg-[#141414] px-3 py-3 text-sm font-mono">{chave}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => copiar(instrucoes(chave), "Instruções copiadas. Cole na conversa com o Muse.")} className="btn-vidro text-sm">Copiar instruções para o Muse</button>
                <button type="button" onClick={() => copiar(chave, "Chave copiada.")} className="btn-vidro text-sm">Copiar só a chave</button>
              </div>
            </>
          ) : cfg ? <p className="text-sm">Chave ativa, criada em {new Date(cfg.criadaEm).toLocaleDateString("pt-BR")}. Por segurança ela não é mostrada de novo: gere outra se perdeu.</p>
            : <p className="text-sm text-suave">Nenhuma chave criada ainda.</p>}
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={gerar} className="btn-vidro text-sm">{cfg ? "Gerar nova chave" : "Gerar chave"}</button>
            {cfg && <button type="button" onClick={revogar} className="text-sm text-suave underline">Revogar chave</button>}
          </div>
        </div>
      )}
      {msg && <p role="status" className="text-sm text-suave">{msg}</p>}
    </section>
  );
}
