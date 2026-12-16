# Deploy 24h Gratuito na Oracle Cloud (Always Free)

Este pacote sobe o motor WhatsApp do Metrifique-se ([`server/whatsapp-server.js`](../../server/whatsapp-server.js)) 24/7 com:
- **HTTPS automático gratuito** via Caddy (`https://wpp.metrifiquese.online`)
- **Disco persistente** (`whatsapp_data:/data`) para não perder o pareamento ao reiniciar
- **Isolamento multi-tenant** (`tenantId` + `accountId`) e proteção por **`WHATSAPP_API_KEY`**
- **Proxy seguro na Vercel** (`/api/whatsapp/:action` → `api/whatsapp-proxy.js`)

---

## Passo 1 — Criar a VM Gratuita na Oracle Cloud
1. Acesse [oracle.com/br/cloud/free](https://www.oracle.com/br/cloud/free/) e crie sua conta (use cartão de crédito físico apenas para validação; o plano Always Free não cobra).
2. Escolha a região **Brazil East (Sao Paulo)** ou **Brazil Southeast (Vinhedo)**.
3. Vá em **Compute → Instances → Create Instance**:
   - **Image:** `Canonical Ubuntu 24.04` (ou `22.04`).
   - **Shape:** tente **`VM.Standard.A1.Flex` (2 OCPUs, 12 GB RAM, Always Free)**. Se der *"Out of host capacity"*, selecione **`VM.Standard.E2.1.Micro` (1 OCPU, 1 GB RAM, Always Free)** — o script já cria 2 GB de swap automático.
   - **SSH Keys:** clique em **Save private key** e guarde o arquivo `.key` no seu Mac (`chmod 400 sua-chave.key`).
   - **Networking:** mantenha **Assign a public IPv4 address** marcado.
4. Clique em **Create** e copie o **Public IP address**.

## Passo 2 — Liberar portas 80 e 443 na Oracle Cloud
1. Na página da instância criada, clique na **Subnet** → **Default Security List** → **Add Ingress Rules**.
2. Preencha:
   - **Source CIDR:** `0.0.0.0/0`
   - **IP Protocol:** `TCP`
   - **Destination Port Range:** `80,443`

## Passo 3 — Apontar o subdomínio DNS
No provedor de DNS de `metrifiquese.online`, crie um registro tipo **`A`**:
- **Nome:** `wpp` *(resultando em `wpp.metrifiquese.online`)*
- **IPv4 / Valor:** IP público da sua VM Oracle
- *(Se usar Cloudflare DNS, deixe a nuvem **cinza / DNS only** inicialmente até o Caddy emitir o certificado SSL.)*

## Passo 4 — Instalar e ligar na VM via SSH
No terminal do seu Mac:
```bash
ssh -i ~/Downloads/sua-chave.key ubuntu@SEU_IP_ORACLE
```

Dentro da VM, rode:
```bash
git clone https://github.com/garciagoedert/metrifiquese.git
cd metrifiquese/deploy/oracle-whatsapp
chmod +x install-ubuntu.sh
./install-ubuntu.sh

cp .env.example .env
echo "Chave sugerida: $(openssl rand -hex 32)"
nano .env
```
No arquivo `.env`, defina:
- `WHATSAPP_DOMAIN=wpp.metrifiquese.online`
- `WHATSAPP_API_KEY=` *(cole a chave gerada acima)*

Agora suba os containers:
```bash
sudo docker compose up -d --build
sudo docker compose logs -f
```

Teste se o HTTPS já está respondendo:
```bash
curl https://wpp.metrifiquese.online/health
```
Deve retornar `{"status":"ok","service":"metrifiquese-whatsapp",...}`.

## Passo 5 — Conectar a Vercel ao Servidor 24h
No painel da **Vercel → Settings → Environment Variables** do projeto Metrifique-se, adicione:
- `WHATSAPP_SERVER_URL` = `https://wpp.metrifiquese.online`
- `WHATSAPP_API_KEY` = *(exatamente a mesma chave colocada no `.env` da VM Oracle)*

Depois faça um **Redeploy** na Vercel (ou um `git push` em `master`).
Pronto! Basta abrir `https://metrifiquese.online/src/html/whatsapp` → **Conectar WhatsApp**, ler o QR Code uma única vez e ele ficará online **24/7**.
