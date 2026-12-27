/**
 * Metrifique-se CRM - Lightweight Multi-language Engine (PT-BR / EN)
 * Zero-dependency client-side i18n with instant reversible switching,
 * URL query support (?lang=en|pt), localStorage persistence, and
 * MutationObserver for dynamically rendered CRM content.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'mq_locale';
  const GEO_CACHE_KEY = 'mq_geo_locale';
  const DEFAULT_LOCALE = 'pt-BR';
  const SUPPORTED_LOCALES = ['pt-BR', 'en'];

  // Complete PT-BR -> EN phrase dictionary covering landing page, auth, public form, and all CRM views.
  const PT_TO_EN = {
    // --- Document titles ---
    'Metrifique-se | O CRM de Vendas e Qualificação de Leads Mais Potente do Mercado': 'Metrifique-se | The Most Powerful Sales & Lead Qualification CRM',
    'Gestão de Empresas (SaaS Super Admin) | Metrifique-se CRM': 'Companies Management (SaaS Super Admin) | Metrifique-se CRM',
    'Automações & Scoring | Metrifique-se CRM Whitelabel': 'Automations & Scoring | Metrifique-se CRM Whitelabel',
    'Formulários & Webhooks | Metrifique-se CRM Whitelabel': 'Forms & Webhooks | Metrifique-se CRM Whitelabel',
    'Configurações da Empresa | Metrifique-se CRM': 'Company Settings | Metrifique-se CRM',
    'Dashboard | Metrifique-se CRM': 'Dashboard | Metrifique-se CRM',
    'Formulário de Captura | Metrifique-se CRM': 'Lead Capture Form | Metrifique-se CRM',
    'Funil de Vendas (Kanban) | Metrifique-se CRM': 'Sales Pipeline (Kanban) | Metrifique-se CRM',
    'Base de Leads | Metrifique-se CRM': 'Leads Database | Metrifique-se CRM',
    'Login & Autenticação | Metrifique-se CRM': 'Login & Authentication | Metrifique-se CRM',
    'Meu Perfil | Metrifique-se CRM Whitelabel': 'My Profile | Metrifique-se CRM Whitelabel',
    'Relatórios & Funil | Metrifique-se CRM': 'Reports & Pipeline | Metrifique-se CRM',
    'WhatsApp Web & Atendimento | Metrifique-se CRM': 'WhatsApp Web & Inbox | Metrifique-se CRM',

    // --- Accessibility & Global Navigation ---
    'Pular para o conteúdo principal': 'Skip to main content',
    'Pular para o formulário': 'Skip to form',
    'Pular para o formulário de acesso': 'Skip to login form',
    'Navegação principal': 'Main navigation',
    'Menu principal': 'Main menu',
    'Buscar no CRM...': 'Search CRM...',
    'Buscar empresa, domínio ou plano...': 'Search company, domain or plan...',
    'Buscar empresa, domínio ou plano': 'Search company, domain or plan',
    'Busca global no CRM (Ctrl/Cmd + K)': 'Global CRM search (Ctrl/Cmd + K)',
    'Abrir busca global no CRM': 'Open global CRM search',
    'Alternar tema claro/escuro': 'Toggle light/dark theme',
    'Recolher / Expandir Menu Lateral': 'Collapse / Expand Sidebar',
    'Recolher ou expandir menu lateral': 'Collapse or expand sidebar',
    'Configurações Whitelabel': 'Whitelabel Settings',
    'Notificações': 'Notifications',
    'Meu Perfil': 'My Profile',
    'Gestão de Empresas': 'Companies',
    'Painel Whitelabel': 'Whitelabel Panel',
    'Sair': 'Sign Out',
    'CRM MENU': 'CRM MENU',
    'SUPER ADMIN MENU': 'SUPER ADMIN MENU',
    'PAINEL SUPER ADMIN SAAS': 'SAAS SUPER ADMIN PANEL',
    'Dashboard': 'Dashboard',
    'Dashboard do CRM': 'CRM Dashboard',
    'Base de Leads': 'Leads',
    'Funil de Vendas (Kanban)': 'Sales Pipeline (Kanban)',
    'WhatsApp & Chat': 'WhatsApp & Chat',
    'Automações & Scoring': 'Automations & Scoring',
    'Formulários & Webhooks': 'Forms & Webhooks',
    'Relatórios & Funil': 'Reports & Pipeline',
    'Personalização da Empresa': 'Company Branding',

    // --- Common Actions & Labels ---
    'Cancelar': 'Cancel',
    'Fechar': 'Close',
    'Salvar': 'Save',
    'Salvar alterações': 'Save changes',
    'Salvar Alterações': 'Save Changes',
    'Excluir': 'Delete',
    'Editar': 'Edit',
    'Voltar': 'Back',
    'Copiar': 'Copy',
    'Ações': 'Actions',
    'Usuário': 'User',
    'E-mail': 'Email',
    'E-mail *': 'Email *',
    'Senha': 'Password',
    'Nome': 'Name',
    'Telefone': 'Phone',
    'Empresa': 'Company',
    'Origem': 'Source',
    'Permissão': 'Role',
    'Carregando...': 'Loading...',
    'Verificando...': 'Checking...',
    'Hoje': 'Today',
    '7 dias': '7 days',
    '30 dias': '30 days',
    'Este mês': 'This month',
    'Mês anterior': 'Last month',
    'Tudo': 'All time',
    'De': 'From',
    'Até': 'To',
    'Limpar Filtros': 'Clear Filters',
    'Ativo': 'Active',
    'Suspenso': 'Suspended',
    'Em dia': 'Up to date',
    'Bloqueado': 'Blocked',
    'Não definida': 'Not set',
    'Ativa Agora': 'Active Now',
    'Acessar': 'Open',
    'Equipe': 'Team',
    'Lead': 'Lead',
    'Leads': 'Leads',
    'Ganhos': 'Won',
    'Conv.': 'Conv.',
    'Receita': 'Revenue',
    'Indicação': 'Referral',
    'Consulta': 'Consultation',
    'Orgânico': 'Organic',
    'Administração': 'Administration',
    'Google Ads': 'Google Ads',
    'Instagram / Meta Ads': 'Instagram / Meta Ads',
    'Administrador': 'Administrator',
    'Gestor / Administração': 'Manager / Ops',
    'Vendedor / Atendente': 'Sales Rep / Agent',
    'Super Admin': 'Super Admin',
    'Super Admin Plataforma': 'Platform Super Admin',
    'Administrador da Empresa': 'Company Administrator',
    'Concluído': 'Completed',
    'Configurar': 'Configure',
    'Importar': 'Import',
    'Ativar': 'Activate',
    'Adicionar': 'Add',
    'Relatórios': 'Reports',
    'Progresso': 'Progress',
    'WhatsApp': 'WhatsApp',
    'E-mail:': 'Email:',
    'Lead:': 'Lead:',

    // --- Landing Page (index.html) ---
    'Recursos': 'Features',
    'Demonstração': 'Live Demo',
    'Planos & Preços': 'Plans & Pricing',
    'Contato Comercial': 'Contact Sales',
    'Fazer Login': 'Sign In',
    'Acessar CRM': 'Open CRM',
    'Plataforma CRM #1 para Vendas & Gestão de Leads': '#1 CRM Platform for Sales & Lead Management',
    'Acelere suas Vendas com o CRM': 'Accelerate Your Sales with',
    'Gerencie contatos, funil Kanban comercial, automações de qualificação e métricas com a plataforma mais potente do mercado. Controle comercial absoluto para a sua equipe.': 'Manage contacts, commercial Kanban pipelines, qualification automations, and analytics in one powerful platform. Total sales control for your team.',
    'Entrar no Metrifique-se CRM': 'Sign In to Metrifique-se CRM',
    'Falar com Consultor': 'Talk to Sales',
    'WhatsApp Nativo Sem Módulo Extra': 'Native WhatsApp, No Extra Add-on',
    'Sem Trava de Recursos por Plano': 'No Artificial Feature Locks',
    'Funis por Segmento': 'Industry Pipeline Templates',
    'Insights Automáticos': 'Automated Insights',
    'Demonstração ao Vivo': 'Live Demo',
    'Leads Capturados': 'Captured Leads',
    'Receita em Pipeline': 'Pipeline Revenue',
    'Funil Comercial Kanban': 'Commercial Kanban Pipeline',
    'Funil Ativo': 'Active Pipeline',
    'Proposta Comercial — Licença Metrifique-se CRM': 'Sales Proposal — Metrifique-se CRM License',
    'RECURSOS E FUNCIONALIDADES': 'FEATURES & CAPABILITIES',
    'Tudo que Sua Operação Comercial Precisa': 'Everything Your Sales Operation Needs',
    'Tecnologia de ponta desenvolvida para organizar seu processo comercial e acelerar o fechamento de vendas.': 'Modern technology built to organize your sales process and close deals faster.',
    'Funil Kanban Comercial': 'Commercial Kanban Pipeline',
    'Visualização clara de cada etapa do seu processo de vendas. Arraste oportunidades via Drag and Drop nativo e controle a receita estimada em tempo real.': 'Clear visibility into every stage of your sales process. Drag and drop opportunities natively and track expected revenue in real time.',
    'Estágios totalmente customizáveis': 'Fully customizable stages',
    'Totalização automática em R$': 'Automatic deal value totals',
    'Histórico de interações por negociação': 'Interaction history per deal',
    'Lead Scoring & Qualificação': 'Lead Scoring & Qualification',
    'Pontuação inteligente baseada no perfil e engajamento dos contatos. Identifique os leads mais quentes para a equipe comercial priorizar o contato.': 'Smart scoring based on contact profile and engagement. Spot the hottest leads so your team prioritizes outreach.',
    'Pontuação dinâmica de 0 a 100': 'Dynamic 0–100 lead score',
    'Regras automáticas de MQL / SQL': 'Automated MQL / SQL rules',
    'Tags de qualificação automática': 'Automatic qualification tags',
    'Formulários & Captura Webhook': 'Forms & Webhook Capture',
    'Integração nativa para entrada automática de novos contatos via Facebook Ads, Elementor, Google Ads, n8n, Make ou formulários embarcados.': 'Native integration to automatically capture leads from Meta Ads, Elementor, Google Ads, n8n, Make, or embedded forms.',
    'Endpoint Webhook JSON dedicado': 'Dedicated JSON webhook endpoint',
    'Gerador de Código de Formulário HTML': 'HTML form code generator',
    'Atribuição automática de origem/UTM': 'Automatic source/UTM attribution',
    'Relatórios & Analytics Avançado': 'Advanced Reports & Analytics',
    'Acompanhe taxas de conversão por etapa, distribuição de receita, negócios ganhos vs perdidos e desempenho individual dos vendedores.': 'Track conversion rates by stage, revenue distribution, won vs. lost deals, and individual rep performance.',
    'Gráficos interativos com ApexCharts': 'Interactive ApexCharts dashboards',
    'Filtros por período e por empresa': 'Filters by date range and company',
    'Análise de motivos de perda': 'Loss reason analysis',
    'Gestão de Equipes & Permissões': 'Team & Role Management',
    'Adicione administradores e vendedores com controle estrito de permissões (Administrador Geral vs Vendedor Operacional).': 'Add admins, managers, and sales reps with strict role-based permissions.',
    'Permissões granulares de acesso': 'Granular access permissions',
    'Atribuição direta de contatos': 'Direct lead assignment',
    'Notificações de atividades em tempo real': 'Real-time activity notifications',
    'Supabase Cloud Multi-tenant': 'Multi-Tenant Supabase Cloud',
    'Arquitetura em nuvem desacoplada com PostgreSQL e segurança Row Level Security (RLS) para isolamento absoluto de dados.': 'Cloud architecture powered by PostgreSQL and Row Level Security (RLS) for strict tenant data isolation.',
    'Sincronização em tempo real via WebSockets': 'Real-time sync via WebSockets',
    'Backup contínuo e isolamento RLS': 'Continuous backups & RLS isolation',
    'Suporte a domínios personalizados': 'Custom domain (CNAME) support',
    'ATENDIMENTO DIRETO NO WHATSAPP': 'DIRECT WHATSAPP SUPPORT',
    'Quer o Metrifique-se CRM na Sua Empresa?': 'Want Metrifique-se CRM for Your Company?',
    'Fale agora com nosso especialista comercial. Configuramos o ambiente para sua empresa em minutos.': 'Talk to our sales specialist now. We set up your workspace in minutes.',
    'Iniciar Conversa no WhatsApp': 'Start WhatsApp Chat',
    'Respondemos em minutos • Seg – Sex, 9h às 18h': 'Replies in minutes • Mon–Fri, 9am to 6pm BRT',
    'Onboarding Guiado': 'Guided Onboarding',
    'Nosso time ajuda a estruturar suas etapas de vendas e importar sua base de contatos.': 'Our team helps structure your sales stages and import your contact list.',
    'Plataforma Própria': 'Dedicated Platform',
    'Ambiente seguro, veloz e otimizado para altas cargas de acessos simultâneos.': 'Secure, fast, and optimized for high concurrent usage.',
    'Ativação Imediata': 'Fast Activation',
    'Do cadastro inicial à operação rodando. Processo rápido e pronto para vender.': 'From signup to selling in no time.',
    'Planos & Investimento': 'Plans & Pricing',
    'Escolha a opção ideal para a escala do seu negócio.': 'Choose the right plan for your business scale.',
    'PLANO PROFISSIONAL': 'PROFESSIONAL PLAN',
    'R$ 297': '$59',
    'R$ 597': '$119',
    'Finalize o pagamento para liberar o acesso': 'Complete payment to unlock access',
    'Pagar com Mercado Pago': 'Pay with Stripe',
    'Cadastrar e Ir para Pagamento': 'Sign Up & Go to Checkout',
    'Escolha seu plano e finalize no Mercado Pago': 'Choose your plan and check out with Stripe',
    'Forma de cobrança *': 'Billing cycle *',
    'Plano *': 'Plan *',
    '/mês': '/mo',
    'Ideal para agências de tráfego, consultorias e equipes comerciais até 10 usuários.': 'Ideal for agencies, consultancies, and sales teams up to 10 users.',
    'Até 10 Usuários Comercial': 'Up to 10 Sales Users',
    'Leads & Contatos Ilimitados': 'Unlimited Leads & Contacts',
    'Funil Kanban Interativo': 'Interactive Kanban Pipeline',
    'Lead Scoring Básico': 'Basic Lead Scoring',
    'Webhooks & Forms de Captura': 'Webhooks & Capture Forms',
    'Contratar via WhatsApp': 'Get Started on WhatsApp',
    'RECOMENDADO': 'RECOMMENDED',
    'PLANO ENTERPRISE': 'ENTERPRISE PLAN',
    'Para operações de grande escala com suporte dedicado e alto volume de dados.': 'For large-scale operations needing dedicated support and high volume.',
    'Usuários Ilimitados': 'Unlimited Users',
    'CNAME Domínio Próprio': 'Custom CNAME Domain',
    'Supabase Dedicated Database': 'Dedicated Supabase Database',
    'Automações & Lead Scoring Avançado': 'Advanced Automations & Lead Scoring',
    'Suporte Prioritário VIP 24/7': '24/7 VIP Priority Support',
    'Contratar Enterprise via WhatsApp': 'Get Enterprise on WhatsApp',
    'Metrifique-se CRM — A solução definitiva para gestão de Leads, Funil Kanban e Automações Comercial.': 'Metrifique-se CRM — The all-in-one solution for Leads, Kanban Pipelines, and Sales Automation.',
    '© 2026 Metrifique-se. Todos os direitos reservados.': '© 2026 Metrifique-se. All rights reserved.',

    // --- Login & Auth (login.html) ---
    'AUTENTICAÇÃO SEGURA SUPABASE': 'SECURE SUPABASE AUTHENTICATION',
    'Gerencie Leads e Vendas com': 'Manage Leads & Sales with',
    'Autonomia Total': 'Full Autonomy',
    'Acesse sua conta para visualizar seu funil de negócios Kanban comercial, automações de qualificação e métricas em tempo real.': 'Sign in to access your sales Kanban pipeline, qualification automations, and real-time analytics.',
    'Proprietário da Conta (Gestor Master)': 'Account Owner (Master Admin)',
    '"O Metrifique-se me permitiu entregar um CRM completo com a minha marca e autenticação Supabase para todos os meus clientes de tráfego pago."': '"Metrifique-se let me deliver a complete whitelabel CRM with Supabase authentication for all my paid-traffic clients."',
    'Criar Conta': 'Create Account',
    'Acessar Metrifique-se CRM': 'Sign In to Metrifique-se CRM',
    'Entre com suas credenciais salvas na nuvem': 'Enter your cloud account credentials',
    'Criar Nova Conta': 'Create New Account',
    'Cadastre-se na plataforma com Supabase Auth': 'Sign up with Supabase Auth',
    'Nome Completo': 'Full Name',
    'Seu Nome Completo': 'Your Full Name',
    'E-mail de Acesso': 'Email Address',
    'Esqueceu a senha?': 'Forgot password?',
    'Atenção: ao exibir sua senha, outra pessoa próxima pode vê-la na tela.': 'Warning: revealing your password lets anyone nearby see it.',
    'Cuidado ao revelar sua senha se outra pessoa puder ver sua tela.': 'Be careful revealing your password if someone nearby can see your screen.',
    'Mostrar senha': 'Show password',
    'Ocultar senha': 'Hide password',
    'Lembrar meu acesso neste dispositivo': 'Remember me on this device',
    'Entrar no CRM': 'Sign In to CRM',
    'Cadastrar e Acessar': 'Sign Up & Open CRM',
    'Autenticando...': 'Signing in...',
    'Autenticação alimentada por': 'Authentication powered by',
    'Recuperar Acesso': 'Reset Access',
    'Informe seu e-mail cadastrado para receber o link de redefinição ou instruções da sua conta.': 'Enter your registered email to receive password reset instructions.',
    'E-mail de Acesso *': 'Email Address *',
    'Enviar instruções': 'Send instructions',
    'E-mail não encontrado. Verifique suas credenciais ou entre em contato com o administrador da sua conta.': 'Email not found. Check your credentials or contact your account administrator.',
    'Senha incorreta. Verifique suas credenciais.': 'Incorrect password. Please check your credentials.',
    'Login realizado com sucesso! Carregando dashboard...': 'Signed in successfully! Loading dashboard...',
    'Conta criada com sucesso! Redirecionando para o CRM...': 'Account created successfully! Redirecting to CRM...',
    'Por favor, informe seu nome completo.': 'Please enter your full name.',
    'Erro ao realizar autenticação.': 'Authentication failed.',
    'Não foi possível solicitar a recuperação.': 'Unable to request password reset.',

    // --- Dashboard (dashboard.html) ---
    'Painel de Performance Comercial': 'Sales Performance Dashboard',
    'Visão integrada da sua base de contatos, funil de oportunidades e automações de marketing.': 'Unified view of your contacts, sales pipeline, and marketing automations.',
    'Guia Inicial': 'Quick Start',
    'Ver Contatos': 'View Contacts',
    'Funil de Vendas': 'Sales Pipeline',
    'Guia de Inicialização Rápida': 'Quick Start Guide',
    'Setup em 5 minutos': '5-minute setup',
    'Siga o passo a passo para colocar seu CRM operando com autonomia total sem precisar de consultor': 'Follow these steps to launch your CRM with full autonomy.',
    '80% Concluído': '80% Complete',
    '1. Marca & Logo': '1. Brand & Logo',
    'Identidade visual configurada': 'Visual identity configured',
    '2. Funil de Segmento': '2. Industry Pipeline',
    'Escolher modelo pronto': 'Choose a ready template',
    '3. Cadastrar Leads': '3. Add Leads',
    'Base de contatos': 'Contacts database',
    '4. Novo Negócio': '4. New Deal',
    'Oportunidade no Kanban': 'Opportunity on Kanban',
    'Criar Card': 'Create Card',
    '5. Automações': '5. Automations',
    'Lead Scoring & Disparos': 'Lead Scoring & Triggers',
    'Filtros do Painel': 'Dashboard Filters',
    'Período (Data de Entrada)': 'Period (Entry Date)',
    'Responsável': 'Owner',
    'Todos os Responsáveis': 'All Owners',
    'Tags de Origem': 'Source Tags',
    'Estágio do Lead': 'Lead Stage',
    'Todos os Estágios': 'All Stages',
    'Oportunidade': 'Opportunity',
    'Cliente': 'Customer',
    'Perdido': 'Lost',
    'Etapa do Funil (Kanban)': 'Pipeline Stage (Kanban)',
    'Todas as Colunas': 'All Columns',
    'Leads no Período': 'Leads in Period',
    'Taxa de Conversão': 'Conversion Rate',
    'Clientes + Ganhos / Leads': 'Customers + Won / Leads',
    'Valor em Funil Ativo': 'Active Pipeline Value',
    '0 negócios abertos': '0 open deals',
    'Receita Fechada / Ticket': 'Closed Revenue / Avg Deal',
    'Ticket médio: R$ 0,00': 'Avg deal: R$ 0.00',
    'Evolução de Entrada de Leads': 'Lead Intake Over Time',
    'Volume de entradas por Data de Entrada no período filtrado': 'Volume by entry date for the selected period',
    'Ver Base Completa': 'View All Leads',
    'Desempenho por Tag de Origem': 'Performance by Source Tag',
    'Distribuição e taxa de conversão': 'Distribution and conversion rate',
    'Funil de Conversão': 'Conversion Funnel',
    'Distribuição pelas etapas selecionadas': 'Distribution across selected stages',
    'Performance por Responsável': 'Performance by Owner',
    'Leads, conversões e receita por membro da equipe': 'Leads, conversions, and revenue per team member',
    'Ranking de desempenho comercial por responsável': 'Sales performance ranking by owner',
    'Histórico de Ações Recentes': 'Recent Activity Log',
    'Auditoria em tempo real de alterações e atendimentos': 'Real-time audit of changes and interactions',
    'Ver Auditoria Completa': 'View Full Audit Log',
    'Todos os usuários': 'All users',
    'Todas as ações': 'All actions',
    'Cadastros de Lead': 'Lead Created',
    'Edições de Lead': 'Lead Edited',
    'Trocas de Responsável': 'Owner Changes',
    'Movimentações Kanban': 'Kanban Moves',
    'Permissões': 'Permissions',
    'Nenhuma ação registrada ainda.': 'No activity recorded yet.',
    'Tarefas do Dia': 'Today’s Tasks',
    'Tarefas pendentes e próximas do vencimento': 'Pending and upcoming tasks',
    'Nenhuma tarefa pendente. Crie tarefas nos perfis dos contatos.': 'No pending tasks. Create tasks inside contact profiles.',
    'Histórico Global de Ações (Auditoria)': 'Global Activity Log (Audit)',
    'Rastreamento completo de criações, edições, atribuições, movimentações e permissões': 'Complete audit trail of creates, edits, assignments, moves, and role changes',
    'Todos usuários': 'All users',
    'Todos os tipos': 'All types',
    'Lead criado': 'Lead created',
    'Lead editado': 'Lead edited',
    'Estágio alterado': 'Stage changed',
    'Responsável alterado': 'Owner changed',
    'Lead excluído': 'Lead deleted',
    'Oportunidade criada': 'Deal created',
    'Kanban movido': 'Kanban moved',
    'Tarefa concluída': 'Task completed',
    'Permissão alterada': 'Permission changed',
    'Registro de histórico global de ações do CRM': 'CRM global activity log table',
    'Data / Hora': 'Date / Time',
    'Ação': 'Action',
    'Registro': 'Record',
    'Detalhes': 'Details',
    'Sem registros encontrados.': 'No records found.',

    // --- Leads (leads.html) ---
    'Base de Leads & Contatos': 'Leads & Contacts Database',
    'Gerencie seus contatos, origens, responsáveis e histórico de ações.': 'Manage your contacts, sources, owners, and activity history.',
    'Exportar CSV': 'Export CSV',
    'Importar CSV': 'Import CSV',
    'Criar Contato': 'Create Contact',
    'Buscar contatos por nome, e-mail, empresa ou tag': 'Search contacts by name, email, company, or tag',
    'Filtrar por estágio de vida': 'Filter by lifecycle stage',
    'Todas as Etapas': 'All Stages',
    'MQL (Qualificado)': 'MQL (Qualified)',
    'SQL (Vendas)': 'SQL (Sales)',
    'Filtrar por tag de origem': 'Filter by source tag',
    'Todas as Origens': 'All Sources',
    'Filtrar por responsável': 'Filter by owner',
    'Meus Leads': 'My Leads',
    'Sem Responsável (Fila)': 'Unassigned (Queue)',
    'Ordenar leads': 'Sort leads',
    'Entrada (recentes)': 'Entry Date (newest)',
    'Cadastro (recentes)': 'Created (newest)',
    'Maior Score': 'Highest Score',
    'Nome (A-Z)': 'Name (A–Z)',
    'Lista de contatos e leads do CRM': 'CRM contacts and leads list',
    'Contato': 'Contact',
    'Estágio': 'Stage',
    'Origem & Tags': 'Source & Tags',
    'Entrada / Cadastro': 'Entry / Created',
    'Lead Score': 'Lead Score',
    'Criar Novo Contato': 'Create New Contact',
    'Nome Completo *': 'Full Name *',
    'Telefone / WhatsApp': 'Phone / WhatsApp',
    'WhatsApp / Telefone': 'WhatsApp / Phone',
    'Código hexadecimal da cor': 'Color hex code',
    'Puxar Leads do CRM (': 'Pick CRM Leads (',
    'Captação -> Perfil & Vistoria -> Visita Agendada -> Proposta & Crédito -> Contrato Fechado': 'Lead Capture -> Profile & Inspection -> Scheduled Visit -> Proposal & Credit -> Closed Deal',
    'Contato Inicial -> Avaliação Agendada -> Compareceu -> Orçamento -> Tratamento Fechado': 'First Contact -> Assessment Scheduled -> Showed Up -> Quote -> Closed Treatment',
    'Lead Qualificado (MQL) -> Diagnóstico -> Proposta -> Em Negociação -> Contrato Assinado': 'Qualified Lead (MQL) -> Discovery -> Proposal -> Negotiation -> Signed Contract',
    'Carrinho Abandonado -> Atendimento WhatsApp -> Cupom Enviado -> Pedido Concluído': 'Abandoned Cart -> WhatsApp Support -> Coupon Sent -> Order Completed',
    'Inscrição / Lead Inbound -> Qualificação SDR -> Reunião de Aplicação -> Mentoria Vendida': 'Inbound Signup -> SDR Qualification -> Discovery Call -> Coaching Sold',
    'Cada formulário gerado possui a identificação única da sua empresa (': 'Every form generated includes your company’s unique ID (',
    '). Isso garante que, independentemente de onde o formulário for instalado na web, os contatos preenchidos cairão com 100% de segurança exclusivamente na sua plataforma.': '). This guarantees that wherever the form is embedded online, submissions route securely and exclusively to your account.',
    'Cargo / Área': 'Job Title / Area',
    'Origem (Tag Principal) *': 'Source (Primary Tag) *',
    'Data de Entrada *': 'Entry Date *',
    'Data em que o lead chegou (editável).': 'Date the lead arrived (editable).',
    'Score Inicial': 'Initial Score',
    'Responsável pelo Lead': 'Lead Owner',
    'Tags Adicionais (opcional)': 'Additional Tags (optional)',
    'Salvar Contato': 'Save Contact',
    'Editar Dados do Contato': 'Edit Contact Details',
    'Origem (Tag Principal)': 'Source (Primary Tag)',
    'Estágio de Vida': 'Lifecycle Stage',
    'MQL (Marketing Qualified)': 'MQL (Marketing Qualified)',
    'SQL (Sales Qualified)': 'SQL (Sales Qualified)',
    'Lead Score (Pontos)': 'Lead Score (Points)',
    'Data de Entrada': 'Entry Date',
    'Tags Extras': 'Extra Tags',
    'Data de Cadastro no Sistema:': 'System Created Date:',
    'Perfil 360° do Contato': '360° Contact Profile',
    'Nova Tarefa / Atividade': 'New Task / Activity',
    'Tipo de Atividade *': 'Activity Type *',
    'Nota': 'Note',
    'Tarefa': 'Task',
    'Ligação': 'Call',
    'Reunião': 'Meeting',
    'Título *': 'Title *',
    'Descrição / Anotação': 'Description / Notes',
    'Data de Vencimento': 'Due Date',
    'Salvar Atividade': 'Save Activity',
    'Importar Contatos via CSV': 'Import Contacts via CSV',
    'Formato esperado do CSV:': 'Expected CSV format:',
    'nome, email, telefone, empresa, origem': 'name, email, phone, company, source',
    'A primeira linha deve ser o cabeçalho. Separador: vírgula ou ponto-e-vírgula.': 'First row must be the header. Delimiter: comma or semicolon.',
    'Selecione o arquivo .csv ou .txt': 'Select .csv or .txt file',
    'Baixar modelo de planilha': 'Download CSV template',
    '0 contatos encontrados': '0 contacts found',
    'Pré-visualização dos contatos do CSV': 'CSV contacts preview',
    'Ignorar e-mails já cadastrados': 'Skip existing emails',
    'Importar Contatos': 'Import Contacts',

    // --- Kanban (kanban.html) ---
    'Pipeline de Negócios (Deals)': 'Deals Pipeline',
    'Arraste as oportunidades entre as etapas ou use o menu do cartão / setas ← →.': 'Drag deals across stages or use the card menu / ← → arrow keys.',
    'Templates por Segmento': 'Industry Templates',
    'Nova Etapa': 'New Stage',
    'Nova Oportunidade': 'New Deal',
    'Escolher Funil Pronto por Segmento': 'Choose Ready Pipeline Template',
    'Selecione o nicho da sua empresa para aplicar automaticamente a estrutura de etapas e metas ideal.': 'Select your industry to automatically apply ideal pipeline stages.',
    'Imobiliárias & Corretores': 'Real Estate & Brokers',
    '5 Etapas personalizadas': '5 custom stages',
    '4 Etapas personalizadas': '4 custom stages',
    'Aplicar Este Funil': 'Apply Template',
    'Clínicas, Saúde & Estética': 'Clinics, Health & Aesthetics',
    'Prestadores B2B & Agências': 'B2B Services & Agencies',
    'E-commerce & D2C / Varejo': 'E-commerce & Retail',
    'Infoprodutos & Mentorias': 'Digital Products & Coaching',
    'Envio Rápido via WhatsApp': 'Quick WhatsApp Message',
    'Selecione um template pronto ou digite a mensagem': 'Pick a ready template or type a custom message',
    'Contato Destinatário': 'Recipient Contact',
    'Modelo de Mensagem Comercial (Template)': 'Sales Message Template',
    '-- Digitar Mensagem Personalizada --': '-- Write Custom Message --',
    '💬 1. Primeiro Contato & Apresentação': '💬 1. First Contact & Intro',
    '📩 2. Envio & Follow-up de Proposta': '📩 2. Proposal Send & Follow-up',
    '⏰ 3. Lembrete de Reunião Agendada': '⏰ 3. Meeting Reminder',
    '🔄 4. Reativação de Oportunidade Parada': '🔄 4. Stalled Deal Reactivation',
    '🟢 5. Boas-Vindas Pós-Venda & Onboarding': '🟢 5. Post-Sale Welcome & Onboarding',
    'Conteúdo da Mensagem': 'Message Content',
    'As variáveis dinâmicas {nome}, {empresa} e {valor} são aplicadas automaticamente.': 'Dynamic variables {nome}, {empresa}, and {valor} are filled automatically.',
    'Abrir no WhatsApp': 'Open in WhatsApp',
    'Criar Nova Oportunidade': 'Create New Deal',
    'Título da Negociação *': 'Deal Title *',
    'Vincular a um Contato *': 'Link to Contact *',
    'Valor Estimado (R$)': 'Estimated Value',
    'Etapa Inicial': 'Initial Stage',
    'Salvar Oportunidade': 'Save Deal',
    'Adicionar Coluna no Kanban': 'Add Kanban Column',
    'Nome da Nova Coluna / Etapa *': 'New Column / Stage Name *',
    'Cor de Identificação': 'Stage Color',
    'Criar Coluna': 'Create Column',

    // --- Automations (automacoes.html) ---
    'Fluxos de Automação Comercial': 'Sales Automation Workflows',
    'Configure regras automatizadas para atribuição de tarefas e avanço de negociações.': 'Set up automated rules for lead scoring, tags, and stage progression.',
    'Nova Regra': 'New Rule',
    'Criar Regra de Automação': 'Create Automation Rule',
    'Nome da Regra *': 'Rule Name *',
    'Gatilho (Evento Disparador)': 'Trigger (Event)',
    'Score Atingido (>= 50 pts)': 'Score Reached (>= 50 pts)',
    'Novo Contato Criado via Form/Webhook': 'New Contact Created via Form/Webhook',
    'Estágio de Vida Alterado': 'Lifecycle Stage Changed',
    'Ação: Adicionar Tag ao Contato': 'Action: Add Tag to Contact',
    'Ação: Alterar Estágio do Contato': 'Action: Change Contact Stage',
    'MQL (Marketing Qualified Lead)': 'MQL (Marketing Qualified Lead)',
    'SQL (Sales Qualified Lead)': 'SQL (Sales Qualified Lead)',
    'Ativar Regra': 'Activate Rule',

    // --- Capture Forms & Webhooks (capturas.html) ---
    'Formulários & Webhooks de Captura': 'Capture Forms & Webhooks',
    'Crie formulários personalizados para seu site ou landing page e capture leads diretamente na sua base de CRM.': 'Build custom forms for your website or landing page and capture leads directly into your CRM.',
    'Criar Novo Formulário': 'Create New Form',
    'Formulários Ativos': 'Active Forms',
    'Todos os leads preenchidos nestes formulários serão direcionados automaticamente para a sua conta.': 'All leads submitted through these forms route straight into your account.',
    'URL de Webhook Inbound': 'Inbound Webhook URL',
    'Integração com Google Ads, Instagram / Meta Ads, Elementor, Typeform, Make ou n8n': 'Integrate with Google Ads, Instagram / Meta Ads, Elementor, Typeform, Make, or n8n',
    'Endpoint do Webhook (POST JSON)': 'Webhook Endpoint (POST JSON)',
    'URL já vinculada automaticamente à empresa ativa (': 'URL automatically linked to the active company (',
    'Roteamento Multi-tenant Seguro': 'Secure Multi-Tenant Routing',
    'Garantia de isolamento dos leads por empresa': 'Strict lead isolation per company',
    'Lead Scoring Automático (+25 Pts)': 'Automatic Lead Scoring (+25 Pts)',
    'Sempre que um novo lead preenche um formulário de captura, a pontuação do contato é elevada automaticamente em +25 pontos no CRM.': 'Whenever a new lead submits a capture form, their score increases automatically by +25 points.',
    'Construtor Visual de Formulário': 'Visual Form Builder',
    'Personalize campos, cores e textos com visualização em tempo real': 'Customize fields, colors, and copy with live preview',
    'Textos & Estilo Visual': 'Copy & Visual Style',
    'Título do Formulário *': 'Form Title *',
    'Subtítulo / Instrução': 'Subtitle / Helper Text',
    'Texto do Botão *': 'Button Text *',
    'Cor do Botão': 'Button Color',
    'Tema de Cores do Card': 'Card Color Theme',
    '☀️ Claro (Fundo Branco)': '☀️ Light (White Background)',
    '🌙 Escuro (Dark Mode)': '🌙 Dark (Dark Mode)',
    'Campos do Formulário': 'Form Fields',
    'E-mail Comercial': 'Work Email',
    'Nome da Empresa': 'Company Name',
    'Campo de Mensagem / Observações': 'Message / Notes Field',
    'Origem & Ação Pós-Envio': 'Source & Post-Submit Action',
    'Origem do Lead (Source no CRM)': 'Lead Source (in CRM)',
    'Mensagem de Sucesso': 'Success Message',
    'Redirecionar para URL (Opcional)': 'Redirect URL (Optional)',
    'Live Preview em Tempo Real': 'Live Preview',
    'Assim o lead verá no site': 'How leads will see it on your site',
    'Salvar e Gerar Código Embed': 'Save & Generate Embed Code',
    'Código Embed & Link do Formulário': 'Embed Code & Form Link',
    'Formulário de Captura': 'Lead Capture Form',
    'Link Público Direto': 'Direct Public Link',
    'Código IFrame (Elementor / WordPress / Wix)': 'IFrame Code (Elementor / WordPress / Wix)',
    'Script HTML Nativo': 'Native HTML Script',
    'Use este link direto para divulgar na bio do Instagram, grupos do WhatsApp ou e-mail marketing:': 'Use this direct link in Instagram bios, WhatsApp groups, or email campaigns:',
    'Link público do formulário': 'Public form link',
    'Copiar Link': 'Copy Link',
    'Copie e cole este código dentro do bloco de HTML/Custom Code no Elementor, WordPress, Wix ou Webflow:': 'Copy and paste this snippet into an HTML/Custom Code block in Elementor, WordPress, Wix, or Webflow:',
    'Código iframe do formulário': 'Form iframe code',
    'Copiar Código IFrame': 'Copy IFrame Code',
    'Script nativo para incorporar o formulário diretamente na estrutura da página:': 'Native script to embed the form directly into your page:',
    'Código script HTML do formulário': 'Form HTML script code',
    'Copiar Script HTML': 'Copy HTML Script',
    'URL do Webhook copiada!': 'Webhook URL copied!',
    'Link Público copiado!': 'Public link copied!',
    'Código IFrame copiado!': 'IFrame code copied!',
    'Script HTML copiado!': 'HTML script copied!',
    'Nenhum Formulário Criado': 'No Forms Created',
    'Crie seu primeiro formulário personalizado para capturar leads em seu site ou landing page.': 'Create your first custom form to capture leads from your website or landing page.',
    'Criar Primeiro Formulário': 'Create First Form',
    'Código Embed': 'Embed Code',
    'Campos:': 'Fields:',

    // --- Public Form (form.html) ---
    'Solicitar Demonstração': 'Request a Demo',
    'Preencha seus dados para receber o contato de nossa equipe.': 'Fill in your details and our team will reach out shortly.',
    'E-mail Comercial *': 'Work Email *',
    'WhatsApp / Telefone *': 'WhatsApp / Phone *',
    'Mensagem / Observação': 'Message / Notes',
    'Enviar Solicitação': 'Submit Request',
    'Solicitação Enviada!': 'Request Sent!',
    'Obrigado por seu interesse. Nossa equipe já recebeu seus dados e entrará em contato em breve.': 'Thanks for reaching out. Our team received your details and will contact you soon.',
    'Resumo da Solicitação': 'Request Summary',
    'Enviar Nova Solicitação': 'Submit Another Request',
    'Form Captura Powered by Metrifique-se CRM': 'Lead Capture Powered by Metrifique-se CRM',

    // --- Reports (relatorios.html) ---
    'Filtros do Relatório': 'Report Filters',
    'Insights Automáticos de Negócio': 'Automated Business Insights',
    'IA Diagnóstica': 'Diagnostic AI',
    'Alertas acionáveis e diagnósticos gerados em tempo real a partir da performance da sua equipe.': 'Actionable alerts and diagnostics generated in real time from your team performance.',
    'Previsão e Crescimento de Receita (R$)': 'Revenue Forecast & Growth',
    'Histórico de oportunidades ganhas e funil ativo': 'Won opportunities history and active pipeline',
    'Conversão do Funil de Vendas': 'Sales Pipeline Conversion',
    'Origem dos Contatos': 'Contact Sources',

    // --- Whitelabel Settings (configuracoes-whitelabel.html) ---
    'Personalização Visual da Empresa': 'Company Visual Branding',
    'Defina as cores, logo e nome da sua empresa para customizar a interface toda.': 'Set your brand colors, logo, and company name across the entire interface.',
    'Nome da Empresa *': 'Company Name *',
    'URL da Logo (PNG ou SVG) *': 'Logo URL (PNG or SVG) *',
    'Cor Primária da Marca': 'Primary Brand Color',
    'Código hexadecimal da cor primária': 'Primary color hex code',
    'Domínio Personalizado (CNAME)': 'Custom Domain (CNAME)',
    'Salvar Personalização': 'Save Branding',
    'Restaurar Padrão': 'Reset Defaults',
    'Conexão Supabase Cloud': 'Supabase Cloud Connection',
    'Insira suas chaves do Supabase para sincronizar em nuvem.': 'Enter your Supabase keys to sync data in the cloud.',
    'Conectar ao Supabase': 'Connect to Supabase',
    'Membros da Equipe': 'Team Members',
    'Adicione membros e edite permissões de acesso': 'Add members and manage access permissions',
    'Carregando equipe...': 'Loading team...',
    'Adicionar Membro da Equipe': 'Add Team Member',
    'Senha Inicial *': 'Initial Password *',
    'Permissão no CRM *': 'CRM Role *',
    'Vendedor / Atendente (seus leads + fila)': 'Sales Rep / Agent (own leads + queue)',
    'Gestor / Administração (vê tudo + atribui)': 'Manager / Ops (view all + assign)',
    'Administrador (acesso total)': 'Administrator (full access)',
    'Criar Acesso': 'Create Access',

    // --- Profile (perfil.html) ---
    'Gerencie suas informações pessoais e credenciais de acesso.': 'Manage your personal details and login credentials.',
    'Cargo / Função': 'Job Title / Role',
    'Foto de Perfil (Avatar)': 'Profile Picture (Avatar)',
    'Enviar Imagem do Dispositivo': 'Upload Image from Device',
    'Formatações aceitas: JPG, PNG, WEBP. A imagem será otimizada para carregar em qualquer dispositivo.': 'Accepted formats: JPG, PNG, WEBP. Automatically optimized for all devices.',
    'Ou Link / URL Direto da Imagem': 'Or Direct Image URL',
    'Alterar Senha': 'Change Password',
    'Nova Senha': 'New Password',
    'Confirmar Nova Senha': 'Confirm New Password',
    'Salvar Alterações do Perfil': 'Save Profile Changes',
    'Membros da Equipe & Permissões': 'Team Members & Permissions',
    'Controle os níveis de acesso e visibilidade de leads na sua empresa': 'Control access levels and lead visibility in your company',
    'Convidar Usuário': 'Invite User',
    'Acesso total: gerencia equipe, exclui leads/deals, configura Whitelabel e vê todos os dados.': 'Full access: manage team, delete leads/deals, configure branding, and view all data.',
    'Vê todos os leads, reatribui responsáveis, exporta CSV e acompanha Dashboard e Auditoria.': 'Views all leads, reassigns owners, exports CSV, and accesses Dashboard & Audit.',
    'Vê seus próprios leads + fila sem responsável (para assumir) e métricas do seu escopo.': 'Views own leads + unassigned queue (to claim) and personal metrics.',
    'Membros da equipe com acesso ao CRM': 'Team members with CRM access',
    'Nível de Acesso *': 'Access Level *',
    'Vendedor / Atendente — vê seus leads + fila sem dono': 'Sales Rep / Agent — own leads + unassigned queue',
    'Gestor / Administração — vê tudo, atribui leads e auditoria': 'Manager / Ops — view all, assign leads & audit',
    'Administrador — acesso total ao tenant': 'Administrator — full tenant access',
    'A senha padrão criada será': 'The default initial password will be',
    '. O usuário deverá alterá-la no primeiro acesso em Meu Perfil.': '. The user should change it on first login under My Profile.',

    // --- Admin Tenants (admin-tenants.html) ---
    'Modo de Inspeção Ativo:': 'Inspection Mode Active:',
    'Você está visualizando os dados isolados da empresa': 'You are viewing isolated data for',
    'Voltar ao Master Admin': 'Back to Master Admin',
    'Gestão de Empresas & Clientes Whitelabel': 'Companies & Whitelabel Clients',
    'Cadastre novas empresas, edite valores de mensalidade MRR, gerencie a equipe de cada cliente e controle o isolamento multi-tenant.': 'Add new companies, edit MRR pricing, manage each client team, and control multi-tenant isolation.',
    'Cadastrar Nova Empresa Cliente': 'Add New Client Company',
    'Empresas Clientes': 'Client Companies',
    'Supabase DB Conectado': 'Supabase DB Connected',
    'Modo Offline': 'Offline Mode',
    'Receita Mensal (MRR)': 'Monthly Revenue (MRR)',
    'Soma das mensalidades ativas': 'Sum of active subscriptions',
    'A Vencer (7 Dias)': 'Due Soon (7 Days)',
    'Cobrança Antecipada Disponível': 'Early billing reminder ready',
    'Suspensos / Em Atraso': 'Suspended / Overdue',
    'Acesso bloqueado na plataforma': 'Platform access blocked',
    'Gestão Financeira & Acesso das Empresas': 'Billing & Company Access',
    'Acompanhe vencimentos com antecedência, gerencie o status de acesso e cobre via WhatsApp em 1 clique.': 'Track upcoming due dates, control access status, and send WhatsApp reminders in 1 click.',
    'Lista de empresas clientes cadastradas no SaaS': 'SaaS client companies list',
    'Empresa Cliente': 'Client Company',
    'Domínio / CNAME': 'Domain / CNAME',
    'Plano & MRR': 'Plan & MRR',
    'Próximo Vencimento': 'Next Due Date',
    'Status Acesso': 'Access Status',
    'Ações do Super Admin': 'Super Admin Actions',
    '1. Dados da Empresa (Tenant)': '1. Company Details (Tenant)',
    'Nome da Empresa / Agência *': 'Company / Agency Name *',
    'Plano Contratado *': 'Plan *',
    'Plano Agência Whitelabel': 'Agency Whitelabel Plan',
    'Plano Enterprise': 'Enterprise Plan',
    'Plano Personalizado': 'Custom Plan',
    'Mensalidade (MRR R$) *': 'Monthly Price (MRR) *',
    'Próximo Vencimento da Fatura': 'Next Invoice Due Date',
    'WhatsApp para Cobrança (com DDD)': 'Billing WhatsApp Number',
    '2. Dados do Primeiro Usuário Administrador': '2. Primary Admin User',
    'Nome Completo do Admin *': 'Admin Full Name *',
    'Senha Inicial de Acesso *': 'Initial Password *',
    'Criar Empresa & Ativar Acesso': 'Create Company & Activate Access',
    'Editar empresa': 'Edit company',
    'Dados, plano e cobrança': 'Details, plan, and billing',
    'Dados da empresa': 'Company details',
    'Nome da empresa / agência *': 'Company / agency name *',
    'Domínio personalizado (CNAME)': 'Custom domain (CNAME)',
    'Aponte um registro CNAME para o domínio da plataforma.': 'Point a CNAME record to the platform domain.',
    'Plano & acesso': 'Plan & access',
    'Plano contratado *': 'Plan *',
    'Mensalidade (MRR) *': 'Monthly price (MRR) *',
    'Status do acesso *': 'Access status *',
    'Ativo (liberado)': 'Active (enabled)',
    'Suspenso (bloqueado)': 'Suspended (blocked)',
    'Cobrança': 'Billing',
    'Próximo vencimento': 'Next due date',
    'WhatsApp para cobrança': 'Billing WhatsApp',
    'Marca': 'Brand',
    'Cor primária': 'Primary color',
    'Usuários & Permissões da Empresa': 'Company Users & Permissions',
    'Adicione membros, defina permissões de acesso e redefina senhas': 'Add members, set access roles, and reset passwords',
    'Controle total da empresa: equipe, leads, exclusões e Whitelabel.': 'Full company control: team, leads, deletes, and Whitelabel.',
    'Vê todos os leads, atribui responsáveis, exporta CSV e auditoria.': 'Views all leads, assigns owners, exports CSV, and audit log.',
    'Vê apenas seus leads atribuídos + fila sem responsável (para assumir).': 'Views only assigned leads + unassigned queue.',
    'Adicionar Novo Membro nesta Empresa': 'Add New Member to This Company',
    'E-mail (Login) *': 'Email (Login) *',
    'Administrador (acesso total à empresa)': 'Administrator (full company access)',
    'Criar Acesso para Usuário': 'Create User Access',
    'Membros da Equipe Cadastrados': 'Registered Team Members',
    'Lista de membros da equipe cadastrados na empresa': 'Company team members list',
    'E-mail (Login)': 'Email (Login)',
    'Permissão (Editar)': 'Role (Edit)',
    'Nenhum usuário cadastrado nesta empresa ainda.': 'No users registered in this company yet.',

    // --- WhatsApp (whatsapp.html) ---
    'Canais': 'Channels',
    'Novo Canal': 'New Channel',
    'Conversas': 'Conversations',
    'Nova': 'New',
    'Buscar conversas ou telefone': 'Search chats or phone',
    'Todas': 'All',
    'Não Lidas': 'Unread',
    'Grupos': 'Groups',
    'Leads CRM': 'CRM Leads',
    'Carregando status do aparelho...': 'Loading device status...',
    'Mensagem do WhatsApp': 'WhatsApp message',
    'Enviar': 'Send',
    'Canal / Número de Saída': 'Outgoing Channel / Number',
    'Digitar Número WhatsApp': 'Enter WhatsApp Number',
    'Número do WhatsApp (com DDD)': 'WhatsApp Number (with area/country code)',
    'Exemplos:': 'Examples:',
    'ou': 'or',
    'Nome do Contato ou Empresa (Opcional)': 'Contact or Company Name (Optional)',
    'Primeira Mensagem (Opcional)': 'First Message (Optional)',
    'Cadastrar automaticamente como Lead no CRM': 'Automatically save as CRM Lead',
    'Iniciar Conversa': 'Start Chat',
    'Buscar lead': 'Search lead',
    'Canais & Conexões de WhatsApp': 'WhatsApp Channels & Connections',
    'Números Conectados & Canais': 'Connected Numbers & Channels',
    'Adicione vários números (Comercial, Suporte, SDR) e alterne entre eles por abas.': 'Add multiple numbers (Sales, Support, SDR) and switch between tabs.',
    'Adicionar Outro WhatsApp': 'Add Another WhatsApp',
    'Nome do Canal *': 'Channel Name *',
    'Cor': 'Color',
    'Criar & Parear': 'Create & Pair',
    'Pareando canal:': 'Pairing channel:',
    'WhatsApp Principal': 'Primary WhatsApp',
    'Desconectado': 'Disconnected',
    'Conectado': 'Connected',
    'Como parear com o celular:': 'How to pair with your phone:',
    'Abra o WhatsApp': 'Open WhatsApp',
    'no seu aparelho celular.': 'on your mobile phone.',
    'Toque em': 'Tap',
    'Configurações': 'Settings',
    '(ou nos 3 pontinhos) e selecione': '(or the 3-dot menu) and select',
    'Aparelhos Conectados': 'Linked Devices',
    'Toque no botão': 'Tap',
    'Conectar um aparelho': 'Link a Device',
    'Aponte a câmera': 'Point your camera',
    'do celular para o código QR ao lado para validar o acesso deste canal.': 'at the QR code to connect this channel.',
    'Cada canal mantém sessão independente e sincroniza direto com a base de Leads do CRM.': 'Each channel keeps an independent session and syncs directly with your CRM Leads.',
    'Aguardando leitura do código...': 'Waiting for QR scan...',
    'Atualizar QR Code': 'Refresh QR Code',
    'Servidor Externo deste Canal (Oracle Cloud 24h / Evolution API)': 'External Server for This Channel (Oracle Cloud 24/7 / Evolution API)',
    'Nome da Instância': 'Instance Name',
    'URL do Servidor 24h / Evolution': '24/7 Server / Evolution URL',
    'URL de Webhook do Metrifique-se (Registrar na Evolution API)': 'Metrifique-se Webhook URL (Set in Evolution API)',
    'A Evolution API enviará eventos de mensagens e status de conexão para esta URL.': 'Evolution API will send message and connection status events to this URL.',
    'Salvar Configurações deste Canal': 'Save Channel Settings',

    // --- Common Placeholders ---
    'seu@email.com.br': 'you@company.com',
    'Ex: Maria Souza': 'e.g., Jane Doe',
    'Ex: Marcos Silva': 'e.g., Mark Smith',
    'Ex: Agência Grow Digital': 'e.g., Grow Digital Agency',
    'Ex: Solicitar Orçamento Comercial': 'e.g., Request a Quote',
    'Ex: Preencha os dados abaixo e entraremos em contato.': 'e.g., Fill out your details and we will contact you.',
    'Quero Receber Proposta': 'Get My Quote',
    'Ex: Formulário do Site, Landing Page Ebook': 'e.g., Website Form, Ebook Landing Page',
    'Obrigado! Entraremos em contato em breve.': 'Thank you! We will be in touch soon.',
    'Digite sua mensagem...': 'Type a message...',
    'Buscar...': 'Search...'
  };

  // Pattern-based translations for dynamic counters/labels
  const PATTERN_RULES = [
    [/^(\d+)\s+leads$/i, '$1 leads'],
    [/^(\d+)\s+negócios abertos$/i, '$1 open deals'],
    [/^(\d+)\s+contatos encontrados$/i, '$1 contacts found'],
    [/^(\d+)\s+usuário\(s\)$/i, '$1 user(s)'],
    [/^(\d+)\s+Ativas\s*\/\s*(\d+)$/i, '$1 Active / $2'],
    [/^(\d+)%\s+Concluído$/i, '$1% Complete'],
    [/^Vence em (\d+) dia\(s\)$/i, 'Due in $1 day(s)'],
    [/^Vencido há (\d+) dia\(s\)$/i, 'Overdue by $1 day(s)'],
    [/^Ticket médio:\s*(.+)$/i, 'Avg deal: $1'],
    [/^Puxar Leads do CRM \((\d+)\)$/i, 'Pick CRM Leads ($1)'],
    [/^ID:\s*(.+?)\s*•\s*(\d+)\s*usuário\(s\)$/i, 'ID: $1 • $2 user(s)'],
    [/^Editar empresa (.+)$/i, 'Edit company $1'],
    [/^Cobrar (.+) via WhatsApp$/i, 'Bill $1 on WhatsApp'],
    [/^Excluir empresa (.+)$/i, 'Delete company $1'],
    [/^Permissão de (.+)$/i, 'Role for $1'],
    [/^Alterar senha de (.+)$/i, 'Change password for $1'],
    [/^Excluir usuário (.+)$/i, 'Delete user $1'],
    [/^Equipe:\s*(.+)$/i, 'Team: $1']
  ];

  const ATTRS_TO_TRANSLATE = ['placeholder', 'title', 'aria-label', 'data-copy-message'];
  const originalTextMap = new WeakMap();
  let observer = null;
  let pendingApply = false;
  let isApplying = false;

  function hasExplicitPreference() {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = (params.get('lang') || '').toLowerCase();
      if (q === 'en' || q === 'en-us' || q === 'pt' || q === 'pt-br') return true;
      const saved = localStorage.getItem(STORAGE_KEY);
      if (SUPPORTED_LOCALES.includes(saved)) return true;
    } catch (_) {
      // ignore storage errors
    }
    return false;
  }

  function detectBrowserLocale() {
    try {
      const lang = (navigator.language || (navigator.languages && navigator.languages[0]) || '').toLowerCase();
      if (lang) return lang.startsWith('pt') ? 'pt-BR' : 'en';
    } catch (_) {
      // ignore navigator errors
    }
    return DEFAULT_LOCALE;
  }

  function detectInitialLocale() {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = (params.get('lang') || '').toLowerCase();
      if (q === 'en' || q === 'en-us') {
        localStorage.setItem(STORAGE_KEY, 'en');
        return 'en';
      }
      if (q === 'pt' || q === 'pt-br') {
        localStorage.setItem(STORAGE_KEY, 'pt-BR');
        return 'pt-BR';
      }
      const saved = localStorage.getItem(STORAGE_KEY);
      if (SUPPORTED_LOCALES.includes(saved)) return saved;

      const geoCached = sessionStorage.getItem(GEO_CACHE_KEY);
      if (SUPPORTED_LOCALES.includes(geoCached)) return geoCached;
    } catch (_) {
      // ignore storage errors
    }
    return DEFAULT_LOCALE;
  }

  async function detectGeoLocaleIfNeeded() {
    if (hasExplicitPreference()) return;
    try {
      const cached = sessionStorage.getItem(GEO_CACHE_KEY);
      if (SUPPORTED_LOCALES.includes(cached)) {
        if (cached !== currentLocale) {
          currentLocale = cached;
          apply(document.body);
          window.dispatchEvent(new CustomEvent('mq-locale-changed', { detail: { locale: cached, source: 'geo-cache' } }));
        }
        return;
      }
    } catch (_) {
      // ignore storage errors
    }

    let resolved = null;
    try {
      const res = await fetch('/api/geo', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && SUPPORTED_LOCALES.includes(data.locale)) {
          resolved = data.locale;
        }
      }
    } catch (_) {
      // offline or non-Vercel environment: fall back below
    }

    if (!resolved) {
      resolved = detectBrowserLocale();
    }

    try {
      sessionStorage.setItem(GEO_CACHE_KEY, resolved);
    } catch (_) {
      // ignore storage errors
    }

    if (!hasExplicitPreference() && resolved !== currentLocale) {
      currentLocale = resolved;
      apply(document.body);
      window.dispatchEvent(new CustomEvent('mq-locale-changed', { detail: { locale: resolved, source: 'geo' } }));
    }
  }

  let currentLocale = detectInitialLocale();

  function translateText(raw) {
    if (!raw || currentLocale === 'pt-BR') return raw;
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) return raw;

    if (Object.prototype.hasOwnProperty.call(PT_TO_EN, trimmed)) {
      const lead = raw.match(/^\s*/)[0];
      const trail = raw.match(/\s*$/)[0];
      return lead + PT_TO_EN[trimmed] + trail;
    }

    for (const [regex, replacement] of PATTERN_RULES) {
      if (regex.test(trimmed)) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        return lead + trimmed.replace(regex, replacement) + trail;
      }
    }

    return raw;
  }

  function processTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const parent = node.parentElement;
    if (!parent) return;
    const tag = parent.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE' || tag === 'TEXTAREA') return;
    if (parent.closest('[data-no-i18n], .mq-lang-toggle')) return;

    const currentVal = node.nodeValue || '';
    if (!currentVal.trim()) return;

    if (currentLocale === 'pt-BR') {
      if (originalTextMap.has(node)) {
        const orig = originalTextMap.get(node);
        if (node.nodeValue !== orig) node.nodeValue = orig;
      }
      return;
    }

    const baseVal = originalTextMap.has(node) ? originalTextMap.get(node) : currentVal;
    const translated = translateText(baseVal);
    if (translated !== baseVal) {
      if (!originalTextMap.has(node)) originalTextMap.set(node, baseVal);
      if (node.nodeValue !== translated) node.nodeValue = translated;
    }
  }

  function processElementAttrs(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
    if (el.closest('[data-no-i18n], .mq-lang-toggle')) return;

    for (const attr of ATTRS_TO_TRANSLATE) {
      if (!el.hasAttribute(attr)) continue;
      const storeAttr = `data-i18n-orig-${attr}`;
      if (currentLocale === 'pt-BR') {
        if (el.hasAttribute(storeAttr)) {
          el.setAttribute(attr, el.getAttribute(storeAttr));
        }
      } else {
        const base = el.hasAttribute(storeAttr) ? el.getAttribute(storeAttr) : el.getAttribute(attr);
        const translated = translateText(base);
        if (translated !== base) {
          if (!el.hasAttribute(storeAttr)) el.setAttribute(storeAttr, base);
          if (el.getAttribute(attr) !== translated) el.setAttribute(attr, translated);
        }
      }
    }
  }

  function apply(root = document.body) {
    if (!root || isApplying) return;
    isApplying = true;
    try {
      document.documentElement.lang = currentLocale === 'en' ? 'en' : 'pt-BR';

      // Title translation
      const titleEl = document.querySelector('title');
      if (titleEl) {
        if (!titleEl.dataset.i18nOrigTitle) titleEl.dataset.i18nOrigTitle = titleEl.textContent || '';
        const origTitle = titleEl.dataset.i18nOrigTitle;
        titleEl.textContent = currentLocale === 'en' ? translateText(origTitle) : origTitle;
      }

      // Text nodes
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode())) {
        processTextNode(node);
      }

      // Attributes
      if (root.nodeType === Node.ELEMENT_NODE) processElementAttrs(root);
      const selector = ATTRS_TO_TRANSLATE.map(a => `[${a}]`).join(',');
      root.querySelectorAll(selector).forEach(processElementAttrs);

      updateToggleButtons();
    } finally {
      isApplying = false;
    }
  }

  function scheduleApply() {
    if (pendingApply || currentLocale === 'pt-BR') return;
    pendingApply = true;
    requestAnimationFrame(() => {
      pendingApply = false;
      apply(document.body);
    });
  }

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver(() => {
      if (!isApplying && currentLocale === 'en') scheduleApply();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function updateToggleButtons() {
    document.querySelectorAll('.mq-lang-toggle button[data-locale]').forEach(btn => {
      const active = btn.getAttribute('data-locale') === currentLocale;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('active', active);
    });
  }

  function createToggleElement(variant = 'app') {
    const wrap = document.createElement('div');
    wrap.className = `mq-lang-toggle mq-lang-toggle--${variant}`;
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Language / Idioma');
    wrap.setAttribute('data-no-i18n', '');
    wrap.innerHTML = `
      <button type="button" data-locale="pt-BR" aria-pressed="${currentLocale === 'pt-BR'}" class="${currentLocale === 'pt-BR' ? 'active' : ''}" title="Português (Brasil)">PT</button>
      <button type="button" data-locale="en" aria-pressed="${currentLocale === 'en'}" class="${currentLocale === 'en' ? 'active' : ''}" title="English">EN</button>
    `;
    wrap.querySelectorAll('button[data-locale]').forEach(btn => {
      btn.addEventListener('click', () => setLocale(btn.getAttribute('data-locale')));
    });
    return wrap;
  }

  function injectStyles() {
    if (document.getElementById('mq-i18n-styles')) return;
    const style = document.createElement('style');
    style.id = 'mq-i18n-styles';
    style.textContent = `
      .mq-lang-toggle {
        display: inline-flex;
        align-items: center;
        padding: 2px;
        border-radius: 999px;
        border: 1px solid rgba(148, 163, 184, 0.35);
        background: rgba(148, 163, 184, 0.12);
        gap: 2px;
        flex-shrink: 0;
      }
      .mq-lang-toggle button {
        border: 0;
        background: transparent;
        color: #64748B;
        font-size: 11px;
        font-weight: 700;
        line-height: 1;
        padding: 5px 9px;
        border-radius: 999px;
        cursor: pointer;
        transition: background-color .15s ease, color .15s ease;
      }
      .mq-lang-toggle button.active {
        background: var(--theme-primary, #143E2B);
        color: #FFFFFF;
      }
      .mq-lang-toggle--dark,
      .mq-lang-toggle--floating {
        border-color: #27272A;
        background: rgba(24, 24, 27, 0.9);
        backdrop-filter: blur(8px);
      }
      .mq-lang-toggle--dark button,
      .mq-lang-toggle--floating button {
        color: #A1A1AA;
      }
      .mq-lang-toggle--dark button.active,
      .mq-lang-toggle--floating button.active {
        background: #22C55E;
        color: #09090B;
      }
      .mq-lang-toggle--floating {
        position: fixed;
        top: 16px;
        right: 16px;
        z-index: 1050;
      }
      [data-bs-theme="dark"] .mq-lang-toggle--app button {
        color: #CBD5E1;
      }
    `;
    document.head.appendChild(style);
  }

  function injectToggle() {
    if (document.querySelector('.mq-lang-toggle')) return;
    injectStyles();

    const path = (window.location.pathname || '').toLowerCase();

    // 1. CRM App pages (next to theme toggle inside header.app-header)
    const themeToggle = document.querySelector('header.app-header [data-theme-toggle]');
    if (themeToggle && themeToggle.parentElement) {
      themeToggle.parentElement.insertBefore(createToggleElement('app'), themeToggle);
      return;
    }

    // 2. Landing page navbar (index.html)
    const landingActions = document.querySelector('nav .navbar-collapse .d-flex');
    if (landingActions) {
      const isDark = document.documentElement.getAttribute('data-fixed-theme') === 'dark';
      landingActions.prepend(createToggleElement(isDark ? 'dark' : 'app'));
      return;
    }

    // 3. Embedded public form: only show toggle when opened standalone (not inside an iframe)
    if (path.endsWith('/form') || path.endsWith('/form.html')) {
      if (window.self === window.top) {
        document.body.appendChild(createToggleElement('app'));
        const el = document.querySelector('.mq-lang-toggle');
        if (el) {
          el.style.position = 'fixed';
          el.style.top = '12px';
          el.style.right = '12px';
          el.style.zIndex = '1050';
        }
      }
      return;
    }

    // 4. Auth pages (login.html)
    if (document.body) {
      const isDark = document.documentElement.getAttribute('data-fixed-theme') === 'dark';
      const el = createToggleElement(isDark ? 'floating' : 'app');
      if (!isDark) {
        el.style.position = 'fixed';
        el.style.top = '16px';
        el.style.right = '16px';
        el.style.zIndex = '1050';
        el.style.background = 'rgba(255,255,255,0.92)';
        el.style.backdropFilter = 'blur(8px)';
      }
      document.body.appendChild(el);
    }
  }

  function setLocale(nextLocale) {
    const normalized = (nextLocale === 'en' || String(nextLocale).toLowerCase().startsWith('en')) ? 'en' : 'pt-BR';
    currentLocale = normalized;
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch (_) {
      // ignore storage errors
    }
    apply(document.body);
    window.dispatchEvent(new CustomEvent('mq-locale-changed', { detail: { locale: normalized } }));
  }

  function formatDate(value, options = {}) {
    try {
      const d = value instanceof Date ? value : new Date(value);
      return d.toLocaleDateString(currentLocale === 'en' ? 'en-US' : 'pt-BR', options);
    } catch (_) {
      return String(value || '');
    }
  }

  function formatNumber(value, options = {}) {
    try {
      return Number(value || 0).toLocaleString(currentLocale === 'en' ? 'en-US' : 'pt-BR', options);
    } catch (_) {
      return String(value || 0);
    }
  }

  window.mqI18n = {
    getLocale: () => currentLocale,
    setLocale,
    t: translateText,
    apply,
    formatDate,
    formatNumber
  };

  function boot() {
    injectToggle();
    apply(document.body);
    startObserver();
    detectGeoLocaleIfNeeded();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
