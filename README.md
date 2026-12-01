# Giro Premiado

> A moeda do site se chama **coin** (ícone em `public/coin.svg`). Cada giro da roleta custa 1 coin.

Site de roleta onde cada giro consome 1 coin. Somente o admin dá coins, cadastra prêmios, define estoque e probabilidades.

## Rodar

Requer **Node.js 22.5+** (usa o SQLite embutido do Node, sem instalar banco de dados).

```bash
npm install
cp .env.example .env   # edite JWT_SECRET, ADMIN_USER e ADMIN_PASSWORD (12+ caracteres)
npm start
```

- Site: http://localhost:3000
- Painel admin: http://localhost:3000/admin

Os dados ficam no arquivo `giro.db` (ou `roleta.db`, se você já usava a versão anterior). Faça backup dele.

## Fluxo

1. O usuário se cadastra com nome, e-mail, telefone e senha. O **ID da plataforma** é opcional: ligue ou desligue na aba **⚙️ Cadastro** do admin (quando ligado, é obrigatório e único por conta).
2. No admin, aba **Usuários & Coins**, você confere a conta e clica **Aprovar conta**. Só contas aprovadas podem receber coins.
3. Você adiciona (ou remove) coins. A tela do usuário atualiza sozinha a cada 15 s.
4. O usuário gira: perde 1 coin. Sem coins, o botão fica bloqueado.
5. Em **Giros & Entregas** você vê quem ganhou o quê, com contato, e marca como entregue.

## Prêmios e probabilidades

- **Quantidade**: estoque do prêmio; cada vez que sai, diminui 1. Deixe vazio para ilimitado.
- **Probabilidade (%)**: chance do prêmio sair. O ideal é a soma dar 100%.
- Prêmio **esgotado**, **inativo** ou com **0%** sai da roleta e as chances dos outros são redistribuídas proporcionalmente (coluna "chance real").
- Marque **"É não ganhou nada"** para criar fatias como "Não foi dessa vez" (não entram na lista de entregas).

O sorteio é feito **no servidor** com gerador aleatório criptográfico. A animação só mostra o resultado, então o usuário não consegue manipular o prêmio pelo navegador.

## Resgate do prêmio (WhatsApp ou Telegram)

No admin, aba **Resgate do prêmio**, escolha o canal e informe o link:

- **WhatsApp**: `https://wa.me/5511999999999` ou só o número com DDI + DDD. O botão abre a conversa com a mensagem já escrita (prêmio, código do resgate, nome e, se houver, ID da plataforma do jogador).
- **Telegram**: `https://t.me/seuusuario` ou `@seuusuario`. Como o Telegram não aceita mensagem pronta pelo link, ao clicar a mensagem é copiada e o jogador só cola no chat.
- **Nenhum**: o jogador vê só a comemoração e o aviso de que você vai entrar em contato.

Quando alguém ganha, aparece confete, som de vitória e o botão de resgate. O botão também fica no histórico do jogador até você marcar o prêmio como entregue. O **código do resgate** (#número) é o mesmo que aparece na aba **Giros & Entregas**, para você conferir.

## Loja de coins (compra com Pix)

Com a loja ligada (admin → **💰 Loja**), aparece um botão **+** ao lado do saldo, e o botão de girar vira **🛒 Comprar giros** quando os coins acabam. Você cria os **pacotes** (quantidade de coins + preço, com etiqueta opcional e destaque "🔥 mais vendido").

**Valor do coin** (cartão **💲 Valor do coin** na aba Loja)
- Defina quanto custa 1 coin (ex.: R$ 0,50).
- Pacote com preço **em branco** custa automaticamente *coins × valor do coin* e acompanha qualquer mudança no valor.
- Pacote com preço **menor** que o valor normal mostra o preço riscado e "economize X%" na loja.
- Opcional: libere a **compra de quantidade livre** (o jogador escolhe quantos coins quer, entre um mínimo e um máximo que você define). O preço é sempre calculado no servidor.

**Ancoragem de preço**
- O preço normal do coin (padrão **R$ 0,50**) aparece no topo da loja como referência.
- Nos pacotes, informe só o **desconto (%)**: o preço é calculado sobre o preço normal e termina em ,90 (ex.: 50 coins com 20% → de ~~R$ 25,00~~ por **R$ 19,90**).
- Cada pacote mostra o preço cheio riscado, o selo "-20%", "Você economiza R$ X", "≈ +N coins grátis" e o preço por coin comparado ao normal.
- O pacote com maior desconto ganha o selo **MELHOR VALOR**; o marcado por você, **MAIS VENDIDO**.
- A compra avulsa sai pelo preço normal (a âncora). Se o jogador escolher uma quantidade que um pacote cobre pelo mesmo preço ou menos, aparece a sugestão "Melhor negócio: leve o pacote".

**Pix manual (sem taxas)**
1. Em **Configuração da loja**, escolha *Pix manual* e preencha tipo e chave Pix, nome e cidade de quem recebe.
2. O jogador escolhe o pacote e recebe um QR Code / Pix Copia e Cola com o **valor exato** e o **código do pedido** como identificador (ex.: `GP7KQ2M9XA`).
3. Depois de pagar, ele toca em **Já paguei** e o pedido aparece em **Pedidos → Para conferir** (com contador na aba).
4. Você confere no app do banco e clica **Aprovar**: os coins caem na hora e o jogador vê a comemoração.

**Pix automático (Mercado Pago)**
1. Crie uma aplicação no Mercado Pago e configure no servidor: `MP_ACCESS_TOKEN`, `PUBLIC_URL` e `MP_WEBHOOK_SECRET`.
2. Cadastre o webhook `https://SEU-SITE/api/webhooks/mercadopago` com o evento **Pagamentos**.
3. Escolha *Pix automático* no admin. O pagamento é confirmado sozinho em segundos.

**Segurança da loja:** a chave do Mercado Pago fica só no servidor; todo aviso de pagamento tem a assinatura conferida e o pagamento é sempre **reconsultado na API** (valor, código do pedido e situação) antes de liberar coins; cada pedido só libera coins uma vez; no máximo 3 pedidos em aberto por conta. Opcionalmente, compras geram comissão no modo % dos afiliados.

## Bônus

Na aba **Bônus** do admin:

- **Boas-vindas:** coins que cada jogador novo ganha. A tela de entrada mostra "Cadastre-se e ganhe X coins". Libere **quando você aprovar a conta** (recomendado, evita contas falsas) ou **na hora do cadastro**. Cada conta recebe uma única vez.
- **Caixas de presente surpresa:** uma caixa animada aparece no canto da tela do jogador; ao tocar, ela abre e os coins caem no saldo. Você define mínimo e máximo de coins por caixa, chance de aparecer, de quanto em quanto tempo sortear, máximo por jogador por dia, orçamento diário total e em quanto tempo a caixa some. O sorteio é feito no servidor, só contas aprovadas recebem, e recarregar a página não aumenta a chance.

## Eventos e efeitos

Aba **Eventos** do admin:

- **Roleta Lendária:** roleta especial (aro de platina e violeta) com prêmios próprios, por tempo limitado. Cadastre os prêmios em *Prêmios & Probabilidades* escolhendo "Roleta Lendária". Ative na hora ("Ativar agora") ou deixe aparecer sozinha (chance por hora e intervalo mínimo). Pode custar mais coins por giro. Todos os jogadores online veem um alerta e uma faixa com contagem regressiva.
- **Temas sazonais:** Natal (1 a 26/12, neve e pisca-pisca), Ano Novo (27/12 a 2/1, fogos), Carnaval (sexta a quarta de cinzas, calculado todo ano, confete e bandeirinhas) e Halloween (24 a 31/10, morcegos, lua e névoa). Automático pela data ou forçado pelo admin. Mudam cores, luzes da roleta e sons.
- **Notificações no celular:** o jogador ativa pelo menu. Avisos automáticos quando a Lendária aparece, quando o bônus de boas-vindas é liberado e quando uma compra é aprovada; e você pode enviar uma mensagem para todos. No iPhone, só com o app instalado na tela de início.

Efeitos no jogo:
- **BIG WIN:** marque um prêmio como "BIG WIN" e, ao sair, entra uma sequência cinematográfica: a tela escurece, uma linha de luz dourada atravessa o centro e explode, o prêmio surge em dourado metálico com um reflexo de luz, folhas de ouro, poeira dourada e algumas moedas caindo com profundidade.
- **Suspense:** da metade do giro até o resultado, a roleta aproxima, o resto da tela escurece, um tom grave e tenso cresce e o coração acelera de ~65 para ~170 batidas por minuto; tudo corta seco no resultado.
- **Música de lobby:** trilha original gerada no próprio navegador (sem arquivos e sem direitos de terceiros), 108 bpm, com refrão que se repete e variações a cada volta. Começa no primeiro toque do jogador, abaixa durante o giro, quase some no suspense, para no BIG WIN e pausa quando o jogador sai da aba. O jogador liga/desliga em ☰ → Música; o botão de som do topo silencia tudo.
- **Sons e vibração:** só efeitos sonoros (sem vozes); o celular vibra a cada fatia e na vitória (Android; o iPhone não permite pelo navegador). O jogador liga/desliga no menu.

Para o jogador (menu ☰):
- **Instalar app:** vira um app com ícone na tela inicial, em tela cheia (no iPhone, mostra o passo a passo).
- **Limite de gastos:** limite por dia e por mês em reais; compras acima são bloqueadas. Diminuir vale na hora; aumentar ou remover só depois de 24 horas.

## Anúncios (popup)

No admin, aba **Anúncios**, crie popups que aparecem ao entrar no site, a cada recarga da página e logo depois do login.

- Monte o anúncio com blocos: **título** (tamanhos e dourado), **texto**, **imagem** (com link opcional), **áudio**, **vídeo**, **botão** (abre um link, abre a loja de coins ou fecha o anúncio) e **divisória**. Reordene com ↑ ↓; a prévia ao lado mostra exatamente como o jogador vê.
- **Quem vê:** só jogadores logados ou todos (inclusive na tela de entrada).
- **Quando:** todo login/recarga ou só uma vez por jogador (editar o anúncio faz ele aparecer de novo).
- Vários anúncios ativos aparecem em sequência ("1 de 3 · Próximo"), na ordem da lista.
- Arquivos: imagens até 4 MB (JPG, PNG, GIF, WEBP), áudios até 10 MB (MP3, M4A, OGG, WAV), vídeos até 25 MB (MP4, WEBM). Ficam guardados no banco e entram no backup. O tipo real do arquivo é conferido; SVG e outros formatos são recusados.
- Som automático: os navegadores só tocam som sozinho depois de um toque do jogador. Depois do login funciona; numa recarga, o player fica destacado para o jogador tocar.

## Afiliados (convites)

Cada jogador tem um link de convite (`/?ref=CODIGO`) com botão de copiar e de enviar pelo WhatsApp. Na aba **🤝 Afiliados** do admin você escolhe um modo:

- **Desativado**: o programa some do site.
- **🎁 Barra de presentes**: cada convidado aprovado enche 1 casa da barra (1 a 10). Você define quantos giros vale o presente de cada casa (0 = sem presente). Ao completar a 10ª casa, a barra recomeça do zero.
- **📈 Porcentagem por níveis**: quando você dá coins a alguém, quem convidou essa pessoa (nível 1) ganha a % que você definiu, quem convidou esse (nível 2) também, e assim até o nível 6. Frações vão acumulando até virar 1 giro inteiro. Coins ganhos por convite não geram novas comissões.

**Regras contra fraude nos convites**
- O convite só conta depois que você **aprova a conta** do convidado.
- Convidado no **mesmo aparelho** de quem convidou vai para **análise** (aba Afiliados → Aprovar/Recusar). Opcionalmente, mesma **rede (IP)** também.
- No modo %, a corrente para no primeiro convite que não foi aprovado, e contas bloqueadas ou não verificadas não recebem.
- O link de convite de uma conta bloqueada deixa de funcionar.

## Segurança do painel admin (Google Authenticator)

O login do admin tem 2 etapas: usuário/senha **e** o código de 6 dígitos do Google Authenticator (ou Authy, Microsoft Authenticator).

1. No **primeiro acesso** a `/admin`, depois da senha, aparece um QR Code. Leia com o app e digite o código para ativar.
2. Daí em diante, todo login pede o código do app. Cada código só vale uma vez.
3. **Sair de todos os aparelhos** (botão no topo do painel) derruba o admin em qualquer computador ou celular.
4. **Perdeu o celular?** No servidor, rode `npm run reset-2fa` e faça login de novo para cadastrar outro aparelho.

A senha do admin precisa ter 12+ caracteres e o `JWT_SECRET` 32+. Em produção o servidor não inicia com senha fraca.

## Antifraude

| Proteção | Como funciona |
|---|---|
| Contas por aparelho | Máx. 2 contas por celular/computador (cookie de aparelho assinado). |
| Cadastros por rede | Máx. 5 cadastros por IP a cada 24 h. |
| Dados únicos | E-mail, telefone e ID da plataforma não se repetem (ID sem diferenciar maiúsculas). |
| E-mail temporário | Domínios descartáveis (yopmail, mailinator etc.) são recusados. |
| Robôs | Campo armadilha invisível + tempo mínimo de preenchimento do cadastro. |
| Força bruta | Conta travada 15 min após 5 senhas erradas; limite de tentativas por IP em login, cadastro, giro e admin. |
| Giro | Intervalo mínimo de 5 s; desconto do coin é atômico (não dá para girar 2× com 1 coin). |
| Coins | Só para contas aprovadas; o painel avisa e pede confirmação se a conta divide aparelho/rede com outras. |
| Resgate | Código aleatório e único por prêmio (ex.: `K7QM-4XPA`). Busque o código na aba **Giros & Entregas** antes de entregar. |
| Site | Cabeçalhos de segurança (CSP, anti-iframe), proteção CSRF e cookies `httpOnly`. |

A aba **🛡️ Antifraude** mostra contas ligadas (mesmo aparelho ou mesma rede), com botão para bloquear, e o histórico de eventos (cadastros barrados, senhas erradas, tentativas no admin).

Todos os limites podem ser ajustados no `.env` (veja `.env.example`). Se o site ficar atrás de proxy ou CDN (Cloudflare, Nginx, Railway, Render), defina `TRUST_PROXY=1`, senão todos os jogadores aparecem com o mesmo IP.

## Publicar na internet (sempre no ar, sem perder dados)

**Recomendado: Railway, plano Hobby (cerca de US$ 5/mês)** + backup externo grátis no **Cloudflare R2**.
- O site fica ligado 24 h (planos pagos não "dormem").
- Os dados ficam num **volume** (disco permanente): atualizações e reinícios não apagam nada.
- HTTPS automático. Cada `git push` na `main` publica a versão nova sozinho.

> Planos **grátis** (Render Free e parecidos) não servem para o site de verdade: dormem depois de alguns minutos sem visita
> e **não têm disco permanente**, então todos os cadastros somem quando o site reinicia.

### Opção Cloudflare (Workers + Durable Objects, US$ 5/mês)
O mesmo site roda na Cloudflare sem mudar nada para os jogadores (arquivos `wrangler.jsonc` e `cloudflare/`):
- Nunca dorme, abre rápido no Brasil inteiro e tem a proteção da Cloudflare contra ataques.
- O banco fica num **Durable Object com SQLite permanente**; a Cloudflare permite voltar o banco a qualquer ponto
  dos **últimos 30 dias**. Além disso, todo dia uma cópia **criptografada** vai para o **R2** (10 GB grátis).
- Precisa do plano **Workers Paid (US$ 5/mês)**: no plano grátis cada acesso pode usar só 10 ms de processamento
  e a conferência de senha do login passa disso.

Publicar (uma vez):
1. Crie a conta em https://dash.cloudflare.com, assine **Workers Paid** (Workers & Pages → Plans) e ative o **R2**.
2. `npx wrangler login` (ou um token de API com o modelo *Edit Cloudflare Workers* em `CLOUDFLARE_API_TOKEN`).
3. `npx wrangler r2 bucket create giro-premiado-backups`
4. Segredos (um por vez; cada comando pergunta o valor):
   `npx wrangler secret put JWT_SECRET` · `ADMIN_USER` · `ADMIN_PASSWORD` · `BACKUP_PASSWORD`
   (Mercado Pago, se usar: `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `PUBLIC_URL`)
5. `npx wrangler deploy` → o site fica em `https://giro-premiado.<sua-conta>.workers.dev`. Domínio próprio: ajuste `routes` e `PUBLIC_URL` no `wrangler.jsonc` (o www e o workers.dev passam a redirecionar para ele).
   As páginas (pasta `public/`) vão embutidas no próprio Worker: o `build` do `wrangler.jsonc` gera `cloudflare/static-files.js` sozinho.

Depois, para publicar uma versão nova: `npx wrangler deploy`. Testar no computador: `npx wrangler dev` (variáveis em `.dev.vars`).

**Backup na Cloudflare:** o painel mostra o status; **Baixar cópia** gera um arquivo `.sql`. Para transformar qualquer
cópia (a do R2, `diario-segunda.sql.gz.enc`, ou a baixada) num banco normal: `node restore-backup.js <arquivo>`.
Para voltar o banco no tempo (até 30 dias), use a recuperação do Durable Object (PITR) descrita na documentação da Cloudflare.
**Perdeu o celular do Google Authenticator?** Crie o segredo `RESET_2FA` com o valor `sim`, publique, configure de novo
no `/admin` e depois apague o `RESET_2FA`.

### Variáveis obrigatórias

| Variável | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` (sem isso, todos os jogadores parecem ter o mesmo IP e o antifraude bloqueia gente honesta) |
| `DB_PATH` | `/data/giro.db` |
| `JWT_SECRET` | texto aleatório com 64+ caracteres (`openssl rand -hex 32`) |
| `ADMIN_USER` | seu usuário do painel |
| `ADMIN_PASSWORD` | senha forte, 12+ caracteres |

### Passo a passo na Railway
1. Em https://railway.com, entre com o GitHub e assine o plano **Hobby**.
2. **New Project → Deploy from GitHub repo →** `giro-premiado`.
3. No serviço: **Variables** → adicione as variáveis da tabela (e as do backup, abaixo).
4. Clique com o botão direito no serviço → **Attach volume** → caminho **`/data`**. (Sem isso os dados se perdem!)
5. **Settings → Networking → Generate Domain** (endereço `.up.railway.app`) ou **Custom Domain** para o seu domínio.

**Alternativa: Render** (plano pago + disco permanente de US$ 0,25/GB): **New + → Blueprint →** `giro-premiado`. O `render.yaml` já cria o disco em `/data`. Confira o preço atual do plano em render.com/pricing.

### Backup automático (já vem no site)
- **Todo dia** o site guarda sozinho uma cópia completa do banco no próprio disco (as 7 mais novas).
- **Cópia fora do servidor (muito recomendado):** se a hospedagem inteira der problema, nada se perde. Cada cópia vai
  **criptografada** (só abre com a sua senha) para um armazenamento compatível com S3. O Cloudflare R2 dá 10 GB grátis:
  1. Crie uma conta em https://dash.cloudflare.com → **R2** → **Create bucket** (ex.: `giro-backups`).
  2. **R2 → Manage API tokens → Create API token** com permissão *Object Read & Write* só nesse bucket.
  3. Na Railway, adicione as variáveis:

| Variável | Valor |
|---|---|
| `BACKUP_S3_ENDPOINT` | `https://<ID-DA-CONTA>.r2.cloudflarestorage.com` (aparece na página do token) |
| `BACKUP_S3_BUCKET` | `giro-backups` |
| `BACKUP_S3_ACCESS_KEY` | *Access Key ID* do token |
| `BACKUP_S3_SECRET_KEY` | *Secret Access Key* do token |
| `BACKUP_PASSWORD` | uma senha longa só sua (**anote num lugar seguro**: sem ela o backup não abre) |

  No R2 ficam 7 arquivos diários (um por dia da semana) + 1 por mês. O painel admin (**⚙️ Configurações**) mostra se a
  cópia externa está **OK** e tem o botão **Fazer backup agora**.

**Restaurar** (se um dia precisar): baixe o arquivo no R2 (ex.: `diario-segunda.db.gz.enc`) e rode
`node restore-backup.js diario-segunda.db.gz.enc` (pede a `BACKUP_PASSWORD`). Sai um arquivo `.db` normal: pare o site,
coloque-o no lugar do banco (`/data/giro.db`) e ligue de novo.

### Depois de publicar
1. Abra `https://SEU-ENDERECO/admin` e ative o Google Authenticator.
2. Em **⚙️ Configurações**, clique em **Fazer backup agora** e confira que a cópia externa aparece **OK**.
3. Cadastre os prêmios, o canal de resgate e o modo de afiliados.
4. (Opcional) Cadastre `https://SEU-ENDERECO/healthz` no UptimeRobot (grátis) para receber um e-mail se o site cair.

O site responde em `/healthz` para a hospedagem saber se está no ar e reinicia sozinho em caso de falha.
