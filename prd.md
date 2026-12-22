# DataMind MCP
## Product Requirements Document (PRD)

**Product:** DataMind MCP  
**Document Version:** 1.0  
**Product Type:** AI-Powered Business Intelligence and Predictive Analytics Platform  
**Development Approach:** AI-Assisted Full-Stack Development  
**UI/UX Design:** Google Stitch  
**Coding Agent:** Kiro

---

# 1. Product Overview

## 1.1 Introduction

DataMind MCP is an AI-powered business analytics platform that enables users to interact with business data using natural language.

Instead of manually writing SQL queries, navigating multiple databases, or requesting separate analytical reports, users can ask questions in ordinary English.

The system uses a Large Language Model (LLM) to understand user intent and dynamically select appropriate tools through the Model Context Protocol (MCP).

These tools retrieve information from PostgreSQL and MongoDB, perform analytical operations, and invoke a machine-learning pipeline when predictive analysis is required.

The results are presented through an interactive web dashboard containing AI-generated summaries, charts, tables, customer insights, and execution traces.

## 1.2 Product Vision

To develop a secure and intelligent analytics platform that connects natural-language AI, multiple data sources, and machine-learning capabilities into one unified business intelligence experience.

## 1.3 Core Concept

The product follows this workflow:

User Question → LLM Understanding → Dynamic MCP Tool Selection → Database Retrieval → Machine Learning (When Required) → Result Generation → Dashboard Visualization.

## 1.4 Product Objectives

1. Allow non-technical users to interact with business data using natural language.
2. Connect multiple databases through a controlled MCP architecture.
3. Implement dynamic AI-based tool discovery and selection.
4. Combine structured and semi-structured business information.
5. Integrate a machine-learning model for customer churn prediction.
6. Provide interactive business analytics and visualizations.
7. Ensure controlled database access and secure tool execution.
8. Provide visibility into the execution of AI-driven analytical workflows.
9. Evaluate AI tool-selection reliability and ML model performance.

---

# 2. Problem Statement

Businesses frequently store information across different systems.

For example:

- Customer and subscription information may be stored in PostgreSQL.
- Login history and customer activity events may be stored in MongoDB.
- Customer churn predictions may be handled by a separate machine-learning pipeline.
- Business intelligence dashboards may provide only predefined reports.

This creates several problems:

1. Users need technical knowledge to retrieve information.
2. Data must be manually collected and combined.
3. Traditional dashboards cannot answer every new business question.
4. Machine-learning predictions are disconnected from regular analytics.
5. Direct AI access to databases creates security risks.
6. Business analysts spend time preparing repetitive reports.

DataMind MCP addresses these problems by providing a unified natural-language analytics interface with controlled access to multiple data sources and predictive models.

---

# 3. Target Users

## 3.1 Business Managers

Want to understand business performance, customer activity, revenue trends, and potential customer losses without writing database queries.

## 3.2 Business Analysts

Need to investigate business metrics, compare customer segments, and retrieve information from different data sources.

## 3.3 Data Analysts

Need a platform that combines data retrieval, analytical workflows, and predictive machine learning.

## 3.4 System Administrators

Manage users, permissions, database connectivity, and system configuration.

---

# 4. Product Scope

## 4.1 Core MVP Features

The following features define the initial product.

1. Authentication and user management.
2. AI analytics workspace.
3. Natural-language query processing.
4. LLM integration.
5. MCP Client and FastMCP Server.
6. Dynamic tool discovery and routing.
7. PostgreSQL integration.
8. MongoDB integration.
9. Customer churn prediction.
10. Analytics dashboard.
11. Execution trace visualization.
12. Customer analytics.
13. Model performance dashboard.
14. Secure database operations.
15. Error handling and fallback mode.

## 4.2 Out of Scope for Initial MVP

The following should not delay the core implementation:

- Automatic retraining of production models.
- Multiple enterprise LLM providers.
- Real-time streaming analytics.
- Complex multi-tenant enterprise infrastructure.
- Automatic business actions such as cancelling subscriptions.
- Financial transaction execution.
- Autonomous modification of business databases.
- Advanced enterprise data warehouse integrations.

The architecture should remain extensible for future additions.

---

# 5. Technology Stack

## 5.1 Frontend

- React
- TypeScript
- Vite
- Tailwind CSS
- Recharts
- React Router
- Axios or Fetch API

Responsibilities:

- Render application screens.
- Manage user interactions.
- Display analytics.
- Submit natural-language questions.
- Display AI responses.
- Visualize tool execution traces.
- Manage authentication state.

## 5.2 Node.js Backend

- Node.js
- Express.js
- TypeScript
- MCP Client SDK
- LLM API SDK
- JWT authentication
- Request validation

Responsibilities:

- API management.
- Authentication and authorization.
- LLM orchestration.
- MCP Client implementation.
- Dynamic tool discovery.
- Tool selection and execution coordination.
- Request validation.
- Response formatting.
- Error handling and fallback management.

## 5.3 Python Service

- Python
- FastAPI
- FastMCP
- Pandas
- NumPy
- Scikit-learn
- XGBoost (optional)

Responsibilities:

- Expose MCP tools and resources.
- Connect to PostgreSQL and MongoDB.
- Execute approved data retrieval operations.
- Prepare ML features.
- Train and evaluate churn prediction models.
- Generate churn predictions.
- Return structured results.

## 5.4 Databases

**PostgreSQL**

Stores structured information:

- Customers.
- Customer profiles.
- Subscriptions.
- Transactions.
- Revenue records.
- Customer segments.

**MongoDB**

Stores semi-structured information:

- Login events.
- Purchase events.
- Activity logs.
- Support interactions.
- Customer behavior events.

## 5.5 Infrastructure

- Docker
- Docker Compose
- AWS EC2
- GitHub Actions
- Nginx (optional)
- MongoDB Atlas
- Managed PostgreSQL or self-hosted PostgreSQL.

---

# 6. Functional Requirements

## FR-01: Authentication and Authorization

The application must provide secure user authentication.

Requirements:

- Login using email and password.
- Secure password hashing.
- JWT-based authentication.
- Protected application routes.
- Logout functionality.
- Role-based access control.
- Unauthorized users must not access protected APIs.

Initial roles:

**Administrator**
- Access application settings.
- Manage users.
- View system status.
- Manage permitted configurations.

**Analyst**
- Access analytics.
- Submit AI queries.
- View customer information according to permissions.
- View churn predictions and model metrics.

## FR-02: Main Analytics Dashboard

The dashboard must provide a centralized overview of business performance.

Required components:

- Total customers.
- Active customers.
- Inactive customers.
- Customers at risk.
- Churn distribution.
- Revenue overview.
- Customer activity trends.
- Recent analytics queries.
- Database connectivity status.
- ML model status.

Dashboard values must be retrieved from backend APIs rather than hardcoded production data.

## FR-03: Natural-Language Analytics Workspace

Users must be able to submit business questions using ordinary language.

Example questions:

- What was our total revenue last month?
- How many customers are currently active?
- Which enterprise customers have reduced their activity?
- Show customers who have not logged in recently.
- Which customers have the highest churn probability?
- Compare customer activity between two months.
- Identify customers with increasing support requests.

Requirements:

- Text input.
- Submit query functionality.
- Loading state.
- AI response display.
- Query history.
- Error handling.
- Suggested example questions.
- Structured result rendering.

The system must not invent database results when data is unavailable.

## FR-04: Dynamic MCP Tool Routing

This is one of the central product features.

The LLM must receive available MCP tool definitions and determine which tools are required for the user's question.

The system must not rely on one hardcoded workflow for all questions.

Required MCP tools:

### Tool 1: get_customer_metrics()

Purpose:

Retrieve approved structured customer and business metrics from PostgreSQL.

Example inputs:

- Customer filters.
- Date range.
- Customer segment.
- Result limit.

### Tool 2: search_activity_logs()

Purpose:

Retrieve relevant customer activity events from MongoDB.

Example inputs:

- Customer ID.
- Event types.
- Timestamp range.
- Result limit.

### Tool 3: predict_churn()

Purpose:

Invoke the trained churn prediction model.

Example inputs:

- Customer IDs.
- Prepared feature data.

Expected outputs:

- Churn probability.
- Risk category.
- Model version.

### Tool 4: retrieve_domain_context()

Purpose:

Retrieve approved business rules, schema explanations, and metric definitions.

This tool is optional for the first MVP.

The tool server must expose well-defined input schemas and structured outputs.

## FR-05: MCP Resources

The Python FastMCP Server should expose read-only resources.

Examples:

- datamind://schema/postgresql
- datamind://schema/mongodb
- datamind://models/churn/metadata
- datamind://business/rules

Resources provide information to the AI application. Tools perform operations.

## FR-06: Customer Analytics

Provide a customer analytics page containing:

- Customer ID.
- Customer name.
- Customer segment.
- Subscription status.
- Spending.
- Last activity.
- Activity frequency.
- Churn probability.
- Risk category.

Required functionality:

- Search.
- Filtering.
- Sorting.
- Pagination.
- Customer detail view.

## FR-07: Customer Churn Prediction

Implement a complete machine-learning pipeline.

### Data preparation

Prepare customer features such as:

- Purchase count.
- Total spending.
- Days since last activity.
- Login frequency.
- Support requests.
- Subscription type.
- Customer segment.

The final features depend on the selected dataset.

### Candidate models

Compare:

1. Logistic Regression.
2. Random Forest.
3. XGBoost, if practical.

### Evaluation

Evaluate models using:

- Accuracy.
- Precision.
- Recall.
- F1-score.
- ROC-AUC.
- Confusion matrix.

### Prediction output

Each prediction should include:

- Customer ID.
- Churn probability.
- Risk category.
- Model version.
- Relevant explanatory information where available.

Risk categories must use documented, configurable thresholds based on model evaluation.

The system must not claim that predictions are guaranteed outcomes.

## FR-08: AI Execution Trace

Provide an execution trace that shows how a business question was processed.

Required stages:

1. User query received.
2. LLM request initiated.
3. Available MCP tools discovered.
4. Tool schemas loaded.
5. Tool selected.
6. Parameters validated.
7. Tool execution started.
8. Database result received.
9. ML model invoked when required.
10. Final response generated.

Display:

- Execution status.
- Tool name.
- Execution duration.
- Result status.
- Error messages where applicable.

Only display observable execution events. Never expose private LLM chain-of-thought or secrets.

## FR-09: Analytics Visualization

The application must support:

- Bar charts.
- Line charts.
- Pie charts.
- Customer distribution charts.
- Churn risk distribution.
- Activity trends.
- Revenue trends.

Charts must be generated using actual returned data.

## FR-10: Error Handling and Fallback

The application must handle:

- LLM API failure.
- MCP connection failure.
- Database connection failure.
- Invalid tool parameters.
- Unsupported questions.
- Empty results.
- ML prediction errors.
- Request timeouts.

Implement:

- Bounded retries.
- Request timeouts.
- Structured error responses.
- Maximum tool execution steps.
- Clearly labelled demo fallback mode.

Mock or cached results must never be presented as live database results.

---

# 7. System Architecture

## 7.1 Architecture Overview

The system consists of the following components:

1. React Frontend.
2. Node.js Host.
3. LLM Provider.
4. Node.js MCP Client.
5. Python FastAPI + FastMCP Server.
6. PostgreSQL.
7. MongoDB.
8. Machine-Learning Pipeline.

## 7.2 Communication Flow

1. User submits a business question through React.
2. React sends the question to the Node.js API.
3. Node.js authenticates and validates the request.
4. The LLM receives the available tool definitions.
5. The LLM selects the appropriate MCP tools.
6. Node.js MCP Client invokes the Python FastMCP Server.
7. Python retrieves approved information from PostgreSQL or MongoDB.
8. The ML pipeline runs when prediction is required.
9. Results return to the Node.js Host.
10. The LLM generates a response based on the actual tool results.
11. Node.js returns the answer and execution events.
12. React displays the summary, charts, tables, and execution trace.

The system must maintain a clear separation between frontend, host orchestration, MCP tools, databases, and ML functionality.

---

# 8. UI/UX Requirements

## 8.1 Design Direction

The application must have a premium enterprise SaaS appearance.

Design characteristics:

- Dark-first interface.
- Minimal and professional layout.
- Deep charcoal and navy surfaces.
- Subtle blue and violet accents.
- Clear typography.
- Consistent spacing.
- Modern charts.
- Responsive layouts.
- Accessible contrast.
- Reusable design components.

Avoid excessive gradients, unnecessary animations, cluttered layouts, and generic chatbot styling.

Google Stitch will be used to create the initial visual designs and UI concepts.

Kiro will implement the approved designs in React.

## 8.2 Required Screens

### Screen 1: Login

- Product branding.
- Email field.
- Password field.
- Login button.
- Error messages.

### Screen 2: Overview Dashboard

- Sidebar navigation.
- Summary metrics.
- Revenue charts.
- Customer activity.
- Churn overview.
- Recent queries.

### Screen 3: AI Analytics Workspace

- Natural-language input.
- Suggested questions.
- Query history.
- AI response.
- Result tables.
- Result visualizations.

### Screen 4: Customer Analytics

- Customer table.
- Customer search.
- Filters.
- Churn indicators.
- Customer details.

### Screen 5: Churn Prediction

- Risk distribution.
- Customer risk table.
- Model metrics.
- Feature importance.
- Prediction details.

### Screen 6: Execution Trace

- Tool discovery.
- Tool selection.
- Parameter validation.
- Tool execution.
- Database retrieval.
- ML execution.
- Final response.

### Screen 7: Settings

- User profile.
- Database connectivity.
- LLM configuration status.
- System configuration.

---

# 9. API Requirements

The Node.js backend should expose REST APIs.

Suggested endpoints:

## Authentication

- POST /api/v1/auth/login
- POST /api/v1/auth/logout
- GET /api/v1/auth/me

## Analytics

- POST /api/v1/analytics/query
- GET /api/v1/analytics/history
- GET /api/v1/analytics/overview

## Customers

- GET /api/v1/customers
- GET /api/v1/customers/:id
- GET /api/v1/customers/:id/activity

## Churn

- POST /api/v1/churn/predict
- GET /api/v1/churn/overview
- GET /api/v1/churn/model-metrics

## System

- GET /api/v1/health
- GET /api/v1/system/status

All endpoints must have appropriate validation, authentication, authorization, and standardized response formats.

The exact API request and response schemas must be documented before frontend integration.

---

# 10. Database Requirements

## 10.1 PostgreSQL

Initial tables:

### customers

- id
- name
- email
- segment
- created_at
- status

### subscriptions

- id
- customer_id
- subscription_type
- start_date
- end_date
- status

### transactions

- id
- customer_id
- amount
- transaction_date
- transaction_status

### customer_metrics

- id
- customer_id
- purchase_count
- total_spending
- last_activity_date
- login_frequency
- support_requests

## 10.2 MongoDB

Initial collection:

### activity_events

Example fields:

- event_id
- customer_id
- event_type
- timestamp
- metadata

Example event types:

- login
- logout
- purchase
- support_request
- subscription_activity

## 10.3 Data Requirements

Use a documented public dataset or synthetic business data.

The selected dataset must support customer-level churn labels and the required model features.

Data consistency between PostgreSQL and MongoDB must be maintained using shared customer identifiers.

Never use fabricated sample results as actual production analytics.

---

# 11. Security Requirements

Implement:

- JWT authentication.
- Role-based access control.
- Password hashing.
- Server-side secret management.
- Read-only database credentials for analytics operations.
- Parameterized SQL queries.
- Validated MongoDB filters.
- Input validation.
- Query result limits.
- Pagination.
- Request timeouts.
- Rate limiting.
- Safe error handling.
- Sensitive information masking where required.
- Secure logging.

LLM prompts must not be allowed to bypass application permissions or database restrictions.

The AI must never receive unrestricted database credentials.

---

# 12. Non-Functional Requirements

## Performance

- Avoid unnecessary database queries.
- Use pagination for large datasets.
- Implement bounded tool execution.
- Avoid blocking operations in the application.
- Provide loading and timeout states.

## Reliability

- Handle service failures gracefully.
- Implement health checks.
- Support bounded retries.
- Clearly identify demo fallback mode.
- Prevent duplicate execution where appropriate.

## Maintainability

- Use modular architecture.
- Separate business logic from infrastructure.
- Follow consistent naming conventions.
- Document API contracts.
- Use environment-based configuration.
- Maintain automated tests.

## Scalability

- Keep the frontend, Node.js Host, and Python service independently deployable.
- Avoid unnecessary coupling.
- Allow additional databases and MCP tools in future versions.

---

# 13. AI and System Evaluation

The system must be evaluated using a predefined test set.

## 13.1 Tool Selection Evaluation

Test different categories:

- PostgreSQL-only questions.
- MongoDB-only questions.
- Multi-database questions.
- Churn prediction questions.
- Ambiguous questions.
- Invalid requests.
- Unsupported operations.

Measure:

- Tool-selection accuracy.
- Correct tool-sequence rate.
- Invalid tool-call rate.
- Unsupported-claim rate.
- Workflow completion rate.
- Failure and fallback behavior.

## 13.2 ML Evaluation

Compare candidate models and document:

- Dataset source.
- Churn-label definition.
- Feature engineering.
- Train/test methodology.
- Precision.
- Recall.
- F1-score.
- ROC-AUC.
- Confusion matrix.

Do not claim performance before running experiments.

## 13.3 Reliability Evaluation

Evaluate:

- LLM timeouts.
- MCP server failures.
- Database failures.
- Invalid parameters.
- Empty results.
- Maximum execution steps.
- Recovery and fallback behavior.

---

# 14. Development Phases

## Phase 1: Foundation

- Repository setup.
- Monorepo structure.
- React initialization.
- Node.js initialization.
- Python service initialization.
- Environment configuration.
- Basic health endpoints.

Deliverable: Initial application structure with working services.

## Phase 2: Database Integration

- PostgreSQL setup.
- MongoDB setup.
- Schema creation.
- Sample data generation.
- Database connection services.
- Initial data retrieval functions.

Deliverable: Both databases accessible through their respective backend services.

## Phase 3: MCP Implementation

- FastMCP Server.
- MCP tools.
- MCP resources.
- Node.js MCP Client.
- Tool discovery.
- Schema validation.
- Tool invocation.

Deliverable: Working MCP communication between Node.js and Python.

## Phase 4: AI Orchestration

- LLM integration.
- Natural-language query handling.
- Dynamic tool routing.
- Multi-tool execution.
- Response generation.
- Execution trace.

Deliverable: User can ask questions and receive answers based on actual database operations.

## Phase 5: Machine Learning

- Dataset preparation.
- Feature engineering.
- Model training.
- Model comparison.
- Model evaluation.
- Churn prediction tool.
- Prediction explanation.

Deliverable: Integrated and evaluated churn prediction service.

## Phase 6: Frontend Integration

- Google Stitch design implementation.
- Authentication screens.
- Main dashboard.
- AI analytics workspace.
- Customer analytics.
- Churn dashboard.
- Execution trace.
- API integration.

Deliverable: Fully integrated user interface.

## Phase 7: Hardening and Testing

- Authentication testing.
- Authorization testing.
- Tool-routing tests.
- Database tests.
- ML tests.
- API integration tests.
- Error handling.
- Reliability tests.

Deliverable: Evaluated and reliable application.

## Phase 8: Deployment

- Dockerfiles.
- Docker Compose.
- AWS EC2.
- Environment configuration.
- GitHub Actions.
- Automated deployment.
- Health checks.
- Final documentation.

Deliverable: Deployed DataMind MCP application.

---

# 15. Acceptance Criteria

The project will be considered functionally complete when:

1. Users can securely log into the application.
2. Users can submit natural-language business questions.
3. The LLM can discover available MCP tools.
4. The system can dynamically select appropriate tools.
5. PostgreSQL queries return validated business data.
6. MongoDB queries return relevant activity events.
7. Multi-database questions can combine information from both sources.
8. Churn prediction can be invoked through an MCP tool.
9. The ML model has documented evaluation results.
10. The dashboard displays actual returned information.
11. Execution traces display observable tool workflow events.
12. Unauthorized operations are rejected.
13. Invalid requests produce structured errors.
14. Demo fallback is clearly labelled.
15. Docker-based deployment works.
16. Automated CI checks run successfully.

---

# 16. Future Enhancements

Potential future features:

- Additional MCP servers.
- More database integrations.
- Multiple ML prediction models.
- Natural-language report generation.
- Scheduled analytics.
- Business forecasting.
- Advanced anomaly detection.
- Data drift monitoring.
- Enterprise multi-tenancy.
- Custom business tool registration.

These enhancements should not interfere with the initial MVP.

---

# 17. Final Product Definition

DataMind MCP is a custom-built AI analytics platform that combines natural-language interaction, dynamic MCP tool routing, hybrid database retrieval, and machine-learning-based customer churn prediction.

Its central purpose is to transform business questions into controlled analytical workflows and present the resulting information through an interactive dashboard.

The project's technical contribution will be demonstrated through its architecture, working implementation, measurable tool-selection reliability, evaluated ML pipeline, and secure execution of business analytics operations.

The application must be modular, maintainable, extensible, and suitable for future enterprise-level development.