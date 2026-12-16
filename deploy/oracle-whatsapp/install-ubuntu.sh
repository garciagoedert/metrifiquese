#!/usr/bin/env bash
set -euo pipefail

echo "==> [1/4] Atualizando pacotes básicos..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg git openssl

if ! command -v docker >/dev/null 2>&1; then
  echo "==> [2/4] Instalando Docker Engine + Compose..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
else
  echo "==> [2/4] Docker já instalado."
fi

echo "==> [3/4] Liberando portas 80 e 443 no firewall da VM Ubuntu (Oracle iptables)..."
for port in 80 443; do
  if ! sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    sudo iptables -I INPUT 5 -p tcp --dport "$port" -j ACCEPT || sudo iptables -A INPUT -p tcp --dport "$port" -j ACCEPT
  fi
done

if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save || true
elif [ -d /etc/iptables ]; then
  sudo sh -c 'iptables-save > /etc/iptables/rules.v4' || true
fi

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp || true
  sudo ufw allow 443/tcp || true
fi

echo "==> [4/4] Configurando swap de 2 GB (recomendado para VMs 1 GB RAM)..."
if [ ! -f /swapfile ] && [ "$(free -m | awk '/^Mem:/ {print $2}')" -lt 2048 ]; then
  sudo fallocate -l 2G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo ""
echo "Instalação base concluída! Próximo passo:"
echo "  1) Copie .env.example para .env e preencha WHATSAPP_DOMAIN e WHATSAPP_API_KEY"
echo "  2) Rode: sudo docker compose up -d --build"
