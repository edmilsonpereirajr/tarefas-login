# Minhas Tarefas (com login)

Lista de tarefas com cadastro e login. Cada pessoa vê e altera apenas as próprias tarefas.

Feito com **Node.js puro e SQLite**, sem nenhuma dependência externa (sem `npm install`).

![Demonstração do app: cadastro, tarefas, edição, conclusão, busca e filtro por etiqueta](docs/demo.gif)

## Funcionalidades

- Cadastro e login com sessão por cookie
- Criar, editar, concluir e excluir tarefas
- Prioridade (alta, média, baixa), prazo, **etiqueta** e **descrição**
- Editor completo da tarefa (título, etiqueta, prioridade, prazo e descrição)
- **Resumo do dia** com saudação, quantas tarefas estão pendentes, atrasadas ou para hoje, e barra de progresso
- **Busca** por título, descrição ou etiqueta, e filtro por etiqueta com um clique
- Filtros (todas, pendentes, concluídas) e botão para limpar as concluídas
- Aviso de tarefa atrasada e animação ao adicionar e concluir
- Tema claro e escuro (segue o sistema, com botão para trocar) e layout responsivo
- 15 testes automáticos de integração

## Telas

| Página inicial | Tema escuro |
| --- | --- |
| ![Página inicial](docs/login.png) | ![App no tema escuro](docs/app-dark.png) |

| App | Editor da tarefa |
| --- | --- |
| ![App com tarefas](docs/app.png) | ![Editor da tarefa](docs/editor.png) |

<img src="docs/mobile.png" alt="App no celular" width="280" />

## Segurança

- Senhas com hash **scrypt** e salt aleatório (nunca guardadas em texto)
- Token de sessão aleatório; só o hash SHA-256 dele fica no banco
- Cookie `HttpOnly` e `SameSite=Lax` (e `Secure` em produção)
- Mensagem única para senha errada e e-mail inexistente, com tempo de resposta equalizado
- Limite de tentativas de login por IP e e-mail (HTTP 429)
- Isolamento por usuário: toda consulta filtra por `user_id`
- Consultas SQL parametrizadas (sem injeção de SQL)
- Interface escreve dados com `textContent` (sem XSS) e usa Content-Security-Policy
- Proteção contra path traversal ao servir arquivos estáticos
- Migração automática do banco: versões antigas ganham as colunas novas sem perder dados

## Como rodar

Requer **Node.js 22.13 ou superior** (usa o SQLite embutido do Node). Confira com `node -v`.

```bash
node server.js
```

Abra `http://localhost:3000`.

Variáveis de ambiente opcionais:

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `PORT` | `3000` | Porta do servidor |
| `DB_FILE` | `data.db` | Caminho do arquivo do banco SQLite |
| `NODE_ENV` | | Use `production` para marcar o cookie como `Secure` (exige HTTPS) |
| `TRUST_PROXY` | | Use `1` atrás de proxy/hospedagem para ler o IP real do cliente |

## Testes

```bash
npm test
```

Cobrem cadastro, login, isolamento entre usuários, validações, limite de tentativas, cabeçalhos de segurança, path traversal e a migração de bancos antigos.

## API

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/api/register` | Cria conta e já inicia a sessão |
| POST | `/api/login` | Entra |
| POST | `/api/logout` | Sai |
| GET | `/api/me` | Usuário logado |
| GET | `/api/tasks` | Lista as tarefas do usuário |
| POST | `/api/tasks` | Cria tarefa (`title`, `priority`, `dueDate`, `tag`, `description`) |
| PATCH | `/api/tasks/:id` | Atualiza qualquer um destes campos: `title`, `done`, `priority`, `dueDate`, `tag`, `description` |
| DELETE | `/api/tasks/:id` | Exclui |
| DELETE | `/api/tasks?completed=1` | Exclui todas as concluídas |

Regras: título de 1 a 200 caracteres, descrição de até 500, etiqueta de até 24 (guardada em minúsculas) e prazo no formato `AAAA-MM-DD`.

## Estrutura

```
server.js        servidor HTTP, rotas, autenticação e validação
db.js            conexão, criação das tabelas e migração (SQLite)
public/          front-end (HTML, CSS e JavaScript puro)
test/api.test.js testes de integração
docs/            imagens e GIF usados neste README
```

## Deploy

Precisa de uma hospedagem que rode Node de forma contínua e mantenha um disco, porque o banco é um arquivo SQLite. Ambientes serverless (como a Vercel) não guardam esse arquivo. Em Render, Railway ou Fly.io, use `node server.js` como comando de início, defina `NODE_ENV=production` e `TRUST_PROXY=1`, e aponte `DB_FILE` para um disco persistente. Sem disco persistente, o banco é apagado a cada reinício, o que serve apenas para demonstração.

## Autor

Edmilson Pereira JR (SantzzDev)
