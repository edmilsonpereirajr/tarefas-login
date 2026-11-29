# Minhas Tarefas (com login)

Lista de tarefas com cadastro e login. Cada usuário enxerga e altera apenas as próprias tarefas.

Feito com **Node.js puro e SQLite**, sem nenhuma dependência externa (sem `npm install`).

## Funcionalidades

- Cadastro e login com sessão por cookie
- Criar, editar, concluir e excluir tarefas
- Prioridade (alta, média, baixa) e prazo, com aviso de tarefa atrasada
- Filtros (todas, pendentes, concluídas) e botão para limpar as concluídas
- Tema claro e escuro, layout responsivo
- 12 testes automáticos de integração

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

## API

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/api/register` | Cria conta e já inicia a sessão |
| POST | `/api/login` | Entra |
| POST | `/api/logout` | Sai |
| GET | `/api/me` | Usuário logado |
| GET | `/api/tasks` | Lista as tarefas do usuário |
| POST | `/api/tasks` | Cria tarefa (`title`, `priority`, `dueDate`) |
| PATCH | `/api/tasks/:id` | Atualiza (`title`, `done`, `priority`, `dueDate`) |
| DELETE | `/api/tasks/:id` | Exclui |
| DELETE | `/api/tasks?completed=1` | Exclui todas as concluídas |

## Estrutura

```
server.js        servidor HTTP, rotas, autenticação e validação
db.js            conexão e criação das tabelas (SQLite)
public/          front-end (HTML, CSS e JavaScript puro)
test/api.test.js testes de integração
```

## Deploy

Precisa de uma hospedagem que rode Node de forma contínua e mantenha um disco, porque o banco é um arquivo SQLite. Ambientes serverless (como a Vercel) não guardam esse arquivo. Em Render, Railway ou Fly.io, use `node server.js` como comando de início, defina `NODE_ENV=production` e `TRUST_PROXY=1`, e aponte `DB_FILE` para um disco persistente. Sem disco persistente, o banco é apagado a cada reinício, o que serve apenas para demonstração.

## Autor

Edmilson Pereira JR (SantzzDev)
