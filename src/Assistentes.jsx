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
    if (cfg && !window.confirm("Já existe uma conexão. Reconectar apaga a anterior; o Muse só volta a registrar depois de você colar a nova mensagem nele. Continuar?")) return;
    setMsg("");
    try {
      const c = novaChave(), h = await sha256(c);
      if (cfg?.hash) await deleteDoc(doc(db, "chavesApi", cfg.hash)).catch(() => {});
      await setDoc(doc(db, "chavesApi", h), { uid, criadaEm: Date.now() });
      await setDoc(doc(db, "users", uid, "config", "apiChave"), { hash: h, criadaEm: Date.now() });
      setChave(c);
      navigator.clipboard.writeText(instrucoes(c)).then(() => setMsg("Pronto! A mensagem já foi copiada. Toque em Abrir o Muse, cole e envie."), () => setMsg("Toque em Copiar mensagem, abra o Muse, cole e envie."));
    } catch (e) { console.error(e); setMsg("Não consegui gerar a chave. Verifique a internet e tente de novo."); }
  }
  async function revogar() {
    if (!window.confirm("Desconectar o Muse? Ele deixa de registrar lançamentos na sua conta.")) return;
    try {
      if (cfg?.hash) await deleteDoc(doc(db, "chavesApi", cfg.hash));
      await deleteDoc(doc(db, "users", uid, "config", "apiChave"));
      setChave(null);
    } catch (e) { console.error(e); setMsg("Não consegui revogar. Tente de novo."); }
  }
  const copiar = (t, ok) => navigator.clipboard.writeText(t).then(() => setMsg(ok), () => setMsg("Não consegui copiar. Selecione o texto e copie à mão."));

  return (
    <section className={painel}>
      <h2 className="font-bold">Conectar ao Muse</h2>
      <p className="text-sm text-suave">Conecte o Muse, da Meta, à sua conta: o que você falar para ele (ex.: "gastei 55 no mercado no pix") vira lançamento aqui. É só seu: ninguém mais registra na sua conta.</p>
      {cfg === undefined ? <p className="text-sm text-suave">Carregando…</p> : (
        <div className="space-y-3">
          {chave ? (
            <>
              <p className="text-sm font-bold">Falta só colar no Muse:</p>
              <textarea readOnly rows={4} value={instrucoes(chave)} onFocus={(e) => e.target.select()} className="w-full rounded-xl bg-[#141414] px-3 py-3 text-xs font-mono" />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => copiar(instrucoes(chave), "Mensagem copiada. Cole no Muse e envie.")} className="btn-vidro text-sm">Copiar mensagem</button>
                <a href="https://muse.ai" target="_blank" rel="noreferrer" className="btn-vidro text-sm">Abrir o Muse</a>
              </div>
            </>
          ) : cfg ? <p className="text-sm">Muse conectado desde {new Date(cfg.criadaEm).toLocaleDateString("pt-BR")}. Para conectar de novo (outro celular, por exemplo), use Reconectar.</p>
            : <p className="text-sm text-suave">Ainda não conectado.</p>}
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={gerar} className="btn-vidro text-sm">{cfg ? "Reconectar" : "Conectar ao Muse"}</button>
            {cfg && <button type="button" onClick={revogar} className="text-sm text-suave underline">Desconectar</button>}
          </div>
        </div>
      )}
      {msg && <p role="status" className="text-sm text-suave">{msg}</p>}
    </section>
  );
}
