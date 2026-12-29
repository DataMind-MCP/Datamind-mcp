# DataMind MCP user guide

For people who use the application in the browser. Installation and configuration are in the project `README.md`; administrators connecting external databases should read `docs/guides/external-data-sources.md`.

## 1. Sign in and roles

Open the application (local default `http://localhost:5173`) and sign in with your work e-mail and password. After five failed sign-ins within 15 minutes the sign-in is paused for a while. Sessions renew automatically; use **Sign out** in the header to end yours.

| Role | What you can do |
|---|---|
| Viewer | Ask questions about customer metrics, business definitions and aggregate figures. Cannot use activity logs or churn prediction. |
| Data analyst | Everything a viewer can, plus customer activity (MongoDB events) and churn prediction. |
| Admin | Everything an analyst can, plus the admin screens: users, AI providers and external data sources. |

You are limited to a number of questions per minute (viewer 5, analyst 10, admin 30). When the limit is reached the screen says so and you can ask again after a short wait.

## 2. The screens

| Screen | Use it to |
|---|---|
| Overview | See customer totals, status, revenue by month, risk and the latest questions. |
| AI Analytics | Ask questions in plain English and read the answer. |
| Customer Analytics | Search, filter and sort customers, open one customer's detail and activity, export the visible rows as CSV (e-mails are masked). |
| Churn Prediction | See the model's risk bands, the highest-risk customers and the model's measured performance. |
| Query History | Find your earlier questions and their status. |
| Execution Traces | See which tools ran for a question, in order, with timing. |
| Settings | Your account and analytics configuration; admins also manage users and see service status. |

## 3. Asking a question

1. Open **AI Analytics**. Pick the **Data source** if more than one is offered (the default is the DataMind internal dataset).
2. Type the question and press Enter, or choose a suggested question.
3. Watch the card: it lists each tool as it runs, then shows the answer with an executive summary and, when useful, a table and a chart.
4. Use **Cancel** to stop a running question. The card says it was cancelled and the session is stored as aborted. Use **Try again** or **Ask again** to repeat a question.
5. Use **View execution trace** on the card to see the steps the system took.

Good questions name what you want: "Show our five largest enterprise customers by monthly spend", "Show recent activity for CUST-0001", "Which enterprise customers are likely to churn?", "What is our monthly recurring revenue?", "What does churn mean in this system?".

## 4. Reading an answer

- **Tool calls** show where the numbers came from: customer data (PostgreSQL), activity events (MongoDB), the churn model, business definitions, data-source description or a computed metric.
- **Source label.** Answers from an external database say "External source: <name>" with the mapping version. Internal answers carry no such label.
- **Sample data label.** If the system runs on sample data instead of live data, a persistent "Demo data" label is shown on the screen. Treat those figures as examples.
- **Churn risk** is a model score from synthetic training data. The bands (low, medium, high) are operating categories, not calibrated probabilities.
- Numbers in the summary come from tool results. The summary never invents values; if a tool failed or returned nothing, the answer says so.

## 5. What it will not do

DataMind answers questions from data; it does not change it. Requests such as "delete customer CUST-0001", "change a plan" or "send an e-mail" are answered with an explanation and no data is changed. Questions that try to override the system's instructions are blocked with the message "The question was blocked by the security policy. Rephrase it." Words such as "dropped" or "deleted" in an ordinary business question are fine.

Some requests are outside the data: forecasts, per-customer spending history and per-driver churn explanations are not available.

## 6. Messages you may see

| Message | Meaning | What to do |
|---|---|---|
| The question could not be answered | The connection dropped or a service failed | Use **Try again**. |
| Too many requests. Wait a moment and try again. | You reached your per-minute question limit | Wait and ask again. |
| The question needed too many steps / took too long to answer. Try narrowing it. | The model kept calling tools, or the overall time limit was reached | Ask a narrower question. |
| The analytics service is unavailable right now. Try again shortly. | The Python analytics service is down | Wait a moment and retry; tell an administrator if it persists. |
| The configured AI provider is not available. An administrator must fix or replace it. | The language model is not set up or cannot be used | An admin fixes or replaces the provider in Settings. |
| The question was blocked by the security policy | The text matched an injection rule | Rephrase the question. |
| Your account does not have access to this. | Your role cannot use this tool or screen | Ask an admin if you need access. |

## 7. Accessibility

The application is keyboard operable (the first Tab stop is "Skip to main content"), shows a visible focus outline, and has a table alternative for every chart. Below 1024 px wide the sidebar becomes a drawer.

## 8. Admin notes

- **Users** (Settings): create users, change roles, deactivate and reactivate. You cannot lock yourself out: your own account and the last admin are protected.
- **AI providers**: add a provider with your own key, test it, choose the model, and activate it. Keys are stored encrypted. Only one provider is active at a time.
- **Data sources**: connect a read-only PostgreSQL or MongoDB database, map it to the DataMind concepts, validate, activate and grant it to roles. Use a dedicated read-only login. See `docs/guides/external-data-sources.md`.
