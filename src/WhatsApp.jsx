import { useEffect, useState } from "react";
import { deleteDoc, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";

// Número do WhatsApp da Ora (só dígitos, com 55 e DDD). Vem de VITE_WHATSAPP_NUMERO no arquivo .env
const NUMERO = String(import.meta.env.VITE_WHATSAPP_NUMERO || "").replace(/\D/g, "");
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0, O, 1, I (confundem)
const novoCodigo = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALFABETO[b % ALFABETO.length]).join("");
const mascarar = (t) => `+${t.slice(0, 2)} ${t.slice(2, 4)} •••••-${t.slice(-4)}`;

// Liga o seu número de WhatsApp à sua conta: a Ora passa a entender e salvar o que você mandar por lá
export default function WhatsApp({ uid, painel }) {
  const [cfg, setCfg] = useState(undefined);
  const [codigo, setCodigo] = useState(null);
  const [msg, setMsg] = useState("");
  useEffect(() => onSnapshot(doc(db, "users", uid, "config", "whatsapp"), (s) => { setCfg(s.data() || null); if (s.data()?.telefone) setCodigo(null); }), [uid]);

  async function gerar() {
    setMsg("");
    const c = novoCodigo();
    try { await setDoc(doc(db, "whatsappCodigos", c), { uid, expira: Date.now() + 10 * 60 * 1000 }); setCodigo(c); }
    catch (e) { console.error(e); setMsg("Não consegui gerar o código. Verifique a internet e tente de novo."); }
  }
  async function desvincular() {
    if (!window.confirm("Desvincular este número? A Ora para de responder por lá até você vincular de novo.")) return;
    try { await deleteDoc(doc(db, "users", uid, "config", "whatsapp")); } catch (e) { console.error(e); setMsg("Não consegui desvincular. Tente de novo."); }
  }

  return (
    <section className={painel}>
      <h2 className="font-bold">WhatsApp</h2>
      <p className="text-sm text-suave">Fale com a Ora pelo WhatsApp como no chat do app (texto ou áudio). Tudo o que você mandar é entendido, registrado e fica salvo aqui.</p>
      {cfg === undefined ? <p className="text-sm text-suave">Carregando…</p> : cfg?.telefone ? (
        <div className="space-y-3">
          <p className="text-sm">Número vinculado: <b className="tabular-nums">{mascarar(cfg.telefone)}</b></p>
          <button type="button" onClick={desvincular} className="text-sm text-suave underline">Desvincular número</button>
        </div>
      ) : !NUMERO ? (
        <p className="text-sm text-suave">O número da Ora ainda não foi configurado neste app (variável VITE_WHATSAPP_NUMERO). Veja o guia docs/whatsapp.md.</p>
      ) : codigo ? (
        <div className="space-y-3">
          <p className="text-sm">Do WhatsApp que você quer vincular, envie esta mensagem para o número da Ora (vale por 10 minutos):</p>
          <p className="rounded-xl bg-[#141414] px-4 py-3 text-lg font-bold tracking-widest">VINCULAR {codigo}</p>
          <a href={`https://wa.me/${NUMERO}?text=${encodeURIComponent(`VINCULAR ${codigo}`)}`} target="_blank" rel="noreferrer" className="btn-vidro inline-block text-sm">Abrir o WhatsApp com a mensagem pronta</a>
          <p className="text-xs text-suave">Quando a Ora confirmar por lá, esta tela mostra o número vinculado.</p>
        </div>
      ) : (
        <button type="button" onClick={gerar} className="btn-vidro text-sm">Vincular meu WhatsApp</button>
      )}
      {msg && <p role="alert" className="text-sm text-[#F87171]">{msg}</p>}
    </section>
  );
}
