# Ora no WhatsApp: guia de instalação

Você manda mensagem (texto ou áudio) para um número de WhatsApp, a Ora entende como no chat do app, grava em entradas, saídas, investimentos, fixos e categorias, responde por lá e a conversa fica salva no chat do app (marcada "via WhatsApp").

## Como funciona
1. Você fala no WhatsApp. A Meta (API oficial do WhatsApp) avisa a função `whatsapp` do Firebase.
2. A função confere a assinatura da Meta, acha a sua conta pelo número vinculado e processa a mensagem com o mesmo raciocínio do chat (`src/oraBase.js`, `src/lerLocal.js`, `functions/motor.js`).
3. Grava no Firestore e responde no WhatsApp.

## O que é preciso (uma vez só)
| Item | Custo |
|---|---|
| Plano **Blaze** do Firebase (obrigatório para funções) | Pago por uso, com cota gratuita. Para uso pessoal tende a ficar perto de zero. |
| Chave do **Gemini** (Google AI Studio) | Tem cota gratuita |
| App na **Meta for Developers** com o produto WhatsApp | Grátis. O número de teste da Meta serve para uso pessoal (até 5 números de destino). |

Respostas dentro de 24 h depois de uma mensagem sua não são cobradas pela Meta.

## Passo a passo
### 1) Firebase
1. No console do Firebase, projeto `controle-financeiro-kt`, mude para o plano **Blaze**.
2. No Codespace, na pasta do projeto: `git pull`.

### 2) Chave do Gemini
Abra aistudio.google.com/apikey, crie uma chave e copie.

### 3) Meta
1. Entre em developers.facebook.com, **Meus apps > Criar app** (tipo **Empresa/Business**) e adicione o produto **WhatsApp**.
2. Em **WhatsApp > Configuração da API** a Meta mostra um **número de teste**. Anote-o (só os dígitos, com 55 e DDD) e, em "Para", **adicione o seu WhatsApp** como destinatário (ele recebe um código para confirmar).
3. **Chave secreta do app:** Configurações do app > Básico > "Chave secreta do app" (Mostrar). Copie.
4. **Token permanente** (o temporário vence em 24 h): em business.facebook.com > Configurações > Usuários do sistema, crie um usuário do sistema, atribua o app a ele e gere um token com as permissões `whatsapp_business_messaging` e `whatsapp_business_management`. Copie.
5. Invente um **texto de verificação** qualquer (por exemplo, `ora-verifica-2026`).

> Os nomes dos menus da Meta mudam de vez em quando; se algo estiver em outro lugar, procure pelo nome.

### 4) Guardar as chaves no Firebase (no Codespace)
```
firebase functions:secrets:set WHATSAPP_TOKEN
firebase functions:secrets:set WHATSAPP_APP_SECRET
firebase functions:secrets:set WHATSAPP_VERIFY_TOKEN
firebase functions:secrets:set GEMINI_API_KEY
```
Cada comando pede o valor (cole e Enter). Nada disso vai para o GitHub.

### 5) Publicar a função e as regras
```
firebase deploy --only functions,firestore:rules
```
No fim ele mostra a **URL da função `whatsapp`** (algo como `https://whatsapp-xxxxx-rj.a.run.app`). Copie.

### 6) Ligar o webhook na Meta
Em **WhatsApp > Configuração > Webhook**: cole a URL em "URL de retorno de chamada", o texto de verificação do passo 3.5 em "Verificar token", clique em **Verificar e salvar**. Depois, em "Campos do webhook", assine **messages**.

### 7) Número no app
1. No arquivo `.env`, adicione: `VITE_WHATSAPP_NUMERO=5515999999999` (o número de teste da Meta, só dígitos).
2. `npm run build` e `firebase deploy --only hosting`.
3. No app: **Perfil > WhatsApp > Vincular meu WhatsApp**. Mande a mensagem `VINCULAR CODIGO` mostrada (o botão já abre o WhatsApp com ela pronta).
4. Pronto. Mande, por exemplo: `gastei 55 no mercado no pix`.

## Comandos pelo WhatsApp
- Qualquer coisa que você diria no chat do app. Texto ou áudio.
- `desvincular`: solta o número da conta (também dá para fazer no Perfil).

## Segurança
- Só mensagens assinadas pela Meta são aceitas.
- O vínculo usa um código aleatório de 8 caracteres que vale 10 minutos, e cada número tem no máximo 8 tentativas por hora.
- Apague o vínculo no app e o número deixa de ser aceito na hora.
- Se a regra de lançamentos mudar em `src/Chat.jsx`, repita a mudança em `functions/motor.js`. O prompt e o leitor rápido já são compartilhados.

## Problemas comuns
- **"Verificar e salvar" falha:** o texto de verificação não bate com o secret `WHATSAPP_VERIFY_TOKEN`, ou a função não foi publicada.
- **Mandei mensagem e nada responde:** veja os logs com `firebase functions:log`. Confira se assinou o campo `messages` e se o seu número é destinatário do número de teste.
- **Responde "IA instável":** confira a chave do Gemini e os nomes dos modelos em `functions/motor.js` (`gerarComIA`).

---

## Usar pelo Muse (Meta)

O Muse registra por você chamando a API `registrar` (mesmo motor do chat).

1. `firebase deploy --only functions,firestore:rules` (a função `registrar` entra junto com as outras).
2. Ao fim do deploy, o terminal mostra o endereço da `registrar`. Se for diferente de `https://southamerica-east1-controle-financeiro-kt.cloudfunctions.net/registrar`, ponha no `.env`: `VITE_API_REGISTRAR=https://...`
3. `git pull`, `npm run build`, `firebase deploy --only hosting`.
4. No app: **Perfil > Conectar ao Muse > Conectar ao Muse** (gera a conexão e já copia a mensagem).
5. Cole a mensagem na conversa com o Muse (muse.ai ou no WhatsApp) e teste: "gastei 55 no mercado no pix".

A chave aparece só uma vez (no banco fica apenas o hash). Perdeu ou vazou: **Revogar** ou gerar outra no Perfil.
Se o Muse recusar chamar a API, peça a ele para "usar a API pública abaixo com o cabeçalho Authorization". Se ainda assim não chamar, o caminho alternativo é o WhatsApp da própria Ora.
