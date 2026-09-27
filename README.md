DataMind MCP


An MCP-based agentic analytics platform for natural-language querying across hybrid databases and machine-learning prediction.

DataMind MCP allows authorized users to ask business questions in natural language. The system dynamically selects controlled tools through the Model Context Protocol (MCP), retrieves information from PostgreSQL and MongoDB, runs churn prediction when required, and returns structured insights through an interactive dashboard.

The project is designed as a secure, deployable and evaluatable Final Year Project. It combines agentic AI, backend engineering, hybrid data access, machine learning, Docker deployment and CI/CD.




Contents

•
Overview

•
Why DataMind MCP

•
Core Features

•
System Architecture

•
How the System Works

•
MCP Design

•
Machine-Learning Pipeline

•
Backend Engineering

•
Security

•
Technology Stack

•
Repository Structure

•
Getting Started

•
Environment Variables

•
Docker

•
CI/CD and Deployment

•
Testing and Evaluation

•
Project Scope and Milestones

•
Team Responsibilities

•
Limitations

•
License




Overview

Business data is often distributed across different systems:

•
Structured customer, transaction and subscription data in PostgreSQL

•
Semi-structured activity events and logs in MongoDB

•
Customer-risk prediction in a separate machine-learning pipeline

Traditional workflows require users to request database queries, manually combine data and separately run prediction scripts. DataMind MCP brings these steps into one controlled, natural-language workflow.

A user can ask:


Find enterprise customers whose activity has decreased and predict their churn risk.

The system can then:

1.
Retrieve customer metrics from PostgreSQL.

2.
Search activity events in MongoDB.

3.
Prepare the required prediction features.

4.
Run the churn model.

5.
Return a summary, risk table, charts and a trace of executed tools.

The LLM does not receive database credentials and does not receive unrestricted database access. It interacts with approved tools exposed by the MCP Server.




Why DataMind MCP

DataMind MCP addresses three connected problems:

Problem
DataMind MCP approach
Data is distributed across multiple systems
Controlled MCP tools connect the agent to PostgreSQL and MongoDB
Natural-language AI can produce unsafe database actions
Domain-specific tools, validation, limits and read-only access control the operations
Analytics and ML prediction are disconnected
The agent can combine database retrieval and churn prediction in one workflow
Fixed dashboards cannot answer every question
Dynamic tool selection allows different workflows for different user intents
It is difficult to evaluate an AI agent
Tool-selection accuracy, hallucination cases, fallback behaviour and latency are measured




MCP does not automatically make a database secure or remove the need for backend code. Instead, it provides a standard interface through which the AI Host discovers and calls capabilities. DataMind MCP implements the database adapters, business rules, validation and security around that interface.




Core Features

Natural-Language Analytics

Users submit business questions without writing SQL or MongoDB queries.

Dynamic Agent Routing

The LLM selects the required tools based on the intent of each question instead of following one fixed workflow.

Examples:

•
Revenue question → PostgreSQL tool only

•
Activity question → PostgreSQL + MongoDB tools

•
Churn question → PostgreSQL + MongoDB + ML prediction tool

Hybrid Database Access

The system combines structured PostgreSQL metrics with semi-structured MongoDB activity events.

MCP-Based Tool Integration

The Node.js MCP Host discovers and calls controlled tools exposed by the Python FastMCP Server.

Machine-Learning Prediction

The ML pipeline prepares customer features and estimates churn probability and risk level.

Interactive Dashboard

The React dashboard displays:

•
Final summaries

•
Tables

•
Charts

•
Risk levels

•
Tool execution trace

•
Loading and error states

•
Clearly labelled demo fallback results when required

Secure Backend Engineering

The backend includes authentication, authorization, validation, layered design, safe database access, error handling, migrations, logging and health checks.

Deployment and CI/CD

The services are containerized with Docker and designed for AWS EC2 deployment through a GitHub Actions pipeline.




System Architecture

<img width="2398" height="1246" alt="image" src="https://github.com/user-attachments/assets/9192dadf-3505-412e-8fb7-b508972c9acb" />

Main Components

Component
Responsibility
React Dashboard
Login, prompt input, charts, tables, execution trace and error display
Node.js Host
API, authentication, authorization, validation, LLM orchestration, MCP Client and fallback handling
LLM Provider
Understands the question and selects suitable tools
MCP Client
Connects the Node.js Host to the Python MCP Server
Python FastAPI Service
Runs the Python service and health endpoints
Python FastMCP Server
Exposes controlled tools and read-only resources
PostgreSQL
Stores structured customer and business metrics
MongoDB
Stores semi-structured activity events and logs
ML Pipeline
Prepares features, compares models and predicts churn
Docker / AWS / CI/CD
Packages, deploys, tests and updates the system




Runtime Flow

Plain Text


User
  ↓
React Dashboard
  ↓ HTTP API
Node.js Host
  ├── Authentication and authorization
  ├── LLM orchestration
  └── MCP Client
        ↓ MCP
Python FastMCP Server
  ├── PostgreSQL tools
  ├── MongoDB tools
  ├── Churn prediction tool
  └── Domain context
        ↓
PostgreSQL + MongoDB + ML Pipeline






How the System Works

Example question:


Find enterprise customers whose activity has decreased and predict their churn risk.

Execution steps:

1.
The user enters the question in the React dashboard.

2.
The Node.js API authenticates the user and validates the request.

3.
The LLM receives the approved MCP tool definitions.

4.
The LLM selects the required tool or tool sequence.

5.
The Node.js MCP Client sends the tool call to the Python FastMCP Server.

6.
The server retrieves approved data from PostgreSQL and MongoDB.

7.
The ML pipeline prepares features and calculates churn probability.

8.
The LLM combines the structured results into a clear answer.

9.
The Node.js Host transforms the result into a frontend response.

10.
The React dashboard renders the summary, charts, table and execution trace.

The UI displays observable system events such as:

Plain Text


Tools discovered
Schema/context loaded
Tool selected
Parameters validated
Tool executed
Result received
Final answer generated



The UI does not expose private LLM chain-of-thought.




MCP Design

MCP Tools

Tools are executable functions that the LLM can call.

get_customer_metrics

Retrieves approved customer metrics from PostgreSQL.

Typical input groups:

JSON


{
  "filter_params": {
    "segment": "enterprise",
    "status": "active"
  },
  "date_range": {
    "start_date": "YYYY-MM-DD",
    "end_date": "YYYY-MM-DD"
  },
  "limit": 100
}



Controls:

•
Allowlisted filters

•
Parameterized queries

•
Read-only database permissions

•
Date-range limits

•
Maximum result size

•
Role-based access rules

search_activity_logs

Searches selected activity events from MongoDB.

Typical input groups:

JSON


{
  "user_id": "optional-id",
  "event_types": ["login", "purchase", "support"],
  "timestamp_range": {
    "start": "ISO-8601 timestamp",
    "end": "ISO-8601 timestamp"
  },
  "limit": 100
}



Controls:

•
Allowlisted event types

•
Validated identifiers

•
Restricted time ranges

•
Maximum result size

•
No direct user-provided MongoDB operators

•
Selected output fields only

predict_churn

Calculates churn probability for selected customers.

The preferred design is for the Python server to build and validate features from approved database data. The LLM may provide customer IDs, but it should not be trusted to invent the final numeric feature values.

Example output:

JSON


{
  "customer_id": "C101",
  "churn_probability": 0.87,
  "risk_level": "High",
  "model_version": "current-version"
}



retrieve_domain_context

Retrieves approved business rules, schema explanations or model information. This tool is optional for the first MVP.

Typical input:

JSON


{
  "query": "What does high churn risk mean?",
  "topic": "churn"
}



MCP Resources

Resources provide read-only context for the client or model.

Examples:

Plain Text


datamind://schema/postgresql
datamind://schema/mongodb
datamind://models/churn/metadata
datamind://business-rules/analytics



Resources can describe:

•
Database fields

•
Activity event types

•
Feature meanings

•
Churn thresholds

•
Model version information

•
Business rules


Tools perform operations. Resources provide information.




Machine-Learning Pipeline

The ML component is designed as a complete pipeline rather than a single prediction function.

Dataset

The project will use either a suitable public dataset or a synthetic dataset that represents customer, transaction and activity data. The final dataset source and churn-label definition will be documented after selection.

Candidate Features

Depending on the selected dataset, features may include:

•
Purchase count

•
Total spending

•
Days since last activity

•
Login frequency

•
Recent activity change

•
Support requests

•
Subscription type

•
Customer segment

Candidate Models

The project will compare two or three candidate models:

•
Logistic Regression

•
Random Forest

•
XGBoost, if practical for the final environment

A simple baseline will be included for comparison.

Class Imbalance

Churn datasets may contain fewer churned customers than non-churned customers. The project will investigate:

•
Class weights

•
SMOTE applied only to training data

•
Stratified train/test splitting

•
Decision-threshold adjustment

•
Precision-recall analysis

Evaluation Metrics

The following metrics will be measured after training:

•
Accuracy

•
Precision

•
Recall

•
F1-score

•
ROC-AUC

•
Confusion matrix

Accuracy will not be used as the only metric because it can be misleading for imbalanced data.

Feature Analysis and Drift

Feature importance may be analysed using model coefficients, tree-based importance, permutation importance or SHAP if practical. An optional offline routine can compare current feature distributions with training data and evaluate a retrained model before promotion.




Tool-Selection Evaluation

The project evaluates whether the LLM selects the correct MCP tool and workflow.

Test Query Categories

The evaluation set will contain:

•
PostgreSQL-only questions

•
MongoDB-only questions

•
Multi-database questions

•
Churn-prediction questions

•
Questions where ML is not required

•
Ambiguous questions

•
Invalid or incomplete questions

•
Unsupported-action requests

Each query will have an expected tool or tool sequence defined by the team.

Evaluation Measures

Measure
Meaning
Tool-selection accuracy
Whether the LLM selects the required tool or correct sequence
Hallucination rate
Requests for unavailable tools, invalid parameters, unavailable data or unsupported claims
Fallback behaviour
How the system responds when the selected tool or parameters are incorrect
Reliability
Completion rate, timeout handling, bounded retries and safe errors
Latency
Time from prompt submission to final response




When invalid parameters are generated, JSON-schema validation rejects them. The agent can receive a structured error and make a limited correction attempt. After the retry limit, the system returns a safe clarification or failure message.




Backend Engineering

The Node.js backend is organized into layers:

Plain Text


Presentation Layer
        ↓
Application / Service Layer
        ↓
Domain Layer
        ↓
Repository Layer
        ↓
Infrastructure Layer



Layer Responsibilities

Layer
Responsibility
Presentation
Routes, controllers, middleware, request validation and response handling
Application / Service
Analytics workflow, LLM orchestration, MCP calls, authentication use cases and fallback handling
Domain
Roles, permissions, churn rules and analytics business rules
Repository
PostgreSQL/MongoDB access, filtering, pagination and data abstraction
Infrastructure
Database connections, MCP Client, LLM API, configuration, logging and optional Redis




Engineering Requirements

•
Authentication and authorization

•
Role-Based Access Control

•
Syntactic and semantic validation

•
Secure password storage

•
Parameterized database queries

•
Centralized error handling

•
Consistent API responses

•
Database migrations

•
Pagination and result limits

•
Configuration and secrets management

•
Logging and health checks

•
Dockerized services

•
Automated tests

The main database interface uses controlled business tools instead of unrestricted execute_sql(query) access.




Security and Reliability

Security Controls

•
JWT-based authentication

•
Role-based authorization

•
Read-only database users

•
Parameterized PostgreSQL queries

•
Validated MongoDB filters

•
Input, date, page-size and output limits

•
PII masking where required

•
Rate limiting

•
Server-side API keys

•
Secure environment variables

•
Safe error messages

•
Tool execution logs

•
Maximum agent-step limits

The LLM does not receive:

•
Database passwords

•
API secrets

•
Unrestricted database access

•
Unfiltered sensitive records

Reliability and Demo Fallback

The Node.js gateway handles external failures through:

•
Request timeouts

•
Limited retries

•
Prompt and result-size limits

•
Tool-call limits

•
JSON-schema validation

•
Structured error responses

•
Clearly labelled cached or preloaded demo mode

If the LLM provider or network is unavailable during a presentation, the system can use a prepared sample workflow. The UI must clearly display:

Plain Text


Demo fallback mode — this result is preloaded sample data.



This prevents sample output from being presented as a live result.




Technology Stack

Area
Technology
Frontend
React, TypeScript, Tailwind CSS, Recharts
Application backend
Node.js, TypeScript, Express or Fastify
MCP Host/Client
Official MCP TypeScript SDK
MCP Server
Python, FastAPI, FastMCP
Structured database
PostgreSQL / Supabase
Activity database
MongoDB / MongoDB Atlas
Machine learning
scikit-learn, pandas, NumPy, joblib
Optional cache
Redis
Containers
Docker, Docker Compose
Deployment
AWS EC2
CI/CD
GitHub Actions
Reverse proxy
Nginx, if required




Exact package versions should be pinned before implementation and kept consistent across development and deployment environments.




Repository Structure

Plain Text


datamind-mcp/
├── client/                    # React dashboard
├── host/                      # Node.js API and MCP Host
│   └── src/
│       ├── presentation/      # Routes, controllers, middleware
│       ├── application/       # Services, use cases, DTOs
│       ├── domain/             # Business rules and interfaces
│       ├── infrastructure/     # MCP, LLM, repositories, logging
│       ├── config/             # Validated configuration
│       └── errors/             # Typed errors and error handler
├── server/                    # Python FastAPI + FastMCP Server
│   └── app/
│       ├── tools/              # MCP tools
│       ├── resources/          # MCP resources
│       ├── services/            # Analytics and ML services
│       ├── repositories/        # PostgreSQL and MongoDB adapters
│       ├── security/            # Limits, masking and service auth
│       └── models/              # Trained ML pipeline
├── infra/                     # Docker, Compose and Nginx files
├── migrations/                # Database migration files
├── tests/                     # Unit, integration and E2E tests
├── docs/                      # Architecture and evaluation notes
├── .github/workflows/         # CI/CD workflows
├── .env.example               # Example configuration only
├── docker-compose.yml
└── README.md






Getting Started

Prerequisites

Install the following tools:

•
Node.js and npm/pnpm

•
Python 3.11+

•
Docker and Docker Compose

•
PostgreSQL access

•
MongoDB access

•
An LLM provider API key

•
Git

Clone the Repository

Bash


git clone <repository-url>
cd datamind-mcp



Configure Environment Variables

Bash


cp .env.example .env



Fill in the required values locally. Never commit .env or any real secret.

Install Dependencies

Bash


# Node.js Host
cd host
npm install

# Python MCP Server
cd ../server
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt



Start Development Services

Bash


# From the repository root
docker compose up --build



The exact frontend, Host and MCP Server ports are defined in the project configuration.

Run Tests

Bash


# Node.js tests
cd host
npm test

# Python tests
cd ../server
pytest






Environment Variables

Use .env.example as the source of truth. Typical configuration includes:

Plain Text


NODE_ENV=development
HOST_PORT=3000
MCP_SERVER_URL=http://mcp-server:8000/mcp
MCP_SERVICE_TOKEN=replace-with-local-secret
POSTGRES_URL=replace-with-postgres-url
MONGODB_URI=replace-with-mongodb-uri
REDIS_URL=optional
LLM_API_KEY=replace-with-server-side-key
JWT_SECRET=replace-with-long-local-secret
MODEL_PATH=./app/models/churn_pipeline.joblib



Configuration requirements:

•
Validate environment variables at application startup.

•
Keep secrets outside source control.

•
Use GitHub Actions Secrets for CI/CD.

•
Use a suitable AWS secret-management approach for deployment.

•
Do not print tokens, passwords or sensitive records in logs.




Docker

The planned Compose services are:

Plain Text


frontend
host
mcp-server
nginx (optional )
redis (optional)



PostgreSQL and MongoDB can run through managed services such as Supabase and MongoDB Atlas, or through local containers for development and testing.

Recommended container rules:

•
Use separate Dockerfiles for application services.

•
Use pinned dependency versions.

•
Run services as non-root users where practical.

•
Add health checks.

•
Keep secrets out of images.

•
Use restart policies for deployed services.




CI/CD and Deployment

GitHub Actions is responsible for the automated pipeline.

Continuous Integration

On a pull request or push:

1.
Install locked dependencies.

2.
Run formatting, linting and type checks.

3.
Run Node.js and Python tests.

4.
Run integration tests where available.

5.
Build the frontend and backend.

6.
Build Docker images.

7.
Run dependency or container security checks.

Continuous Deployment

On an approved main-branch release:

1.
Build and tag Docker images.

2.
Push images to a registry.

3.
Deploy the tested version to AWS EC2.

4.
Run database migrations.

5.
Restart or update services.

6.
Run health and smoke tests.

7.
Report deployment success or failure.

The first deployment target is a single AWS EC2 instance using Docker Compose. More advanced scaling is outside the first release unless the core system is already stable.




Testing and Evaluation

Functional Testing

•
Registration and login

•
Role permissions

•
Valid and invalid prompts

•
MCP tool discovery

•
PostgreSQL retrieval

•
MongoDB retrieval

•
Churn prediction

•
Dashboard rendering

•
Error and timeout handling

•
Docker health checks

Security Testing

•
Invalid and expired tokens

•
Unauthorized role access

•
SQL injection payloads

•
NoSQL injection payloads

•
Excessive limits and date ranges

•
Prompt-size limits

•
Rate limiting

•
PII leakage checks

•
MCP service authentication failure

AI/ML Evaluation

•
Tool-selection accuracy

•
Hallucination rate

•
Fallback behaviour

•
End-to-end latency

•
ML precision, recall, F1-score and ROC-AUC

•
Confusion matrix

•
Candidate-model comparison

•
Feature-importance analysis

The project will report measured results only after the test set, dataset and experiments are completed.




Project Scope and Milestones

Phase
Main work
Expected result
1. Foundation
Repository structure, basic React/Node.js API, PostgreSQL tool, dataset and baseline model
One simple question works end to end
2. MCP and hybrid data
FastMCP Server, MCP Client, tool discovery, MongoDB tool and execution trace
One question can use multiple sources
3. AI/ML evaluation
Model comparison, imbalance handling, churn tool and tool-selection tests
Measurable AI contribution
4. Backend hardening
Auth, RBAC, validation, errors, limits, masking, migrations, rate limits and fallback
Safe demo system
5. Deployment
Docker, AWS EC2, CI/CD, health checks and final evaluation
Deployed and evaluated FYP







Team Responsibilities

Member 1 — Full-Stack, Backend Engineering and Orchestration

•
React dashboard

•
Layered Node.js backend

•
API design

•
Authentication and authorization

•
Request and semantic validation

•
Error and response handling

•
MCP Host and MCP Client

•
LLM integration and agent loop

•
Dynamic tool-selection workflow

•
Tool-selection evaluation logs

•
Malformed-parameter handling

•
Fallback/demo mode

•
Docker and CI/CD

AI contribution: define expected tool routes, test dynamic workflows, measure tool-selection accuracy and hallucination cases, and improve tool descriptions and prompts.

Member 2 — FastAPI, FastMCP, Databases and ML

•
FastAPI service

•
FastMCP Server

•
MCP tools and resources

•
PostgreSQL and MongoDB drivers

•
Query and output limits

•
Feature preparation

•
Dataset and churn-label preparation

•
Candidate-model training and comparison

•
Class-imbalance handling

•
ML evaluation

•
Feature-importance analysis

•
Tool-level validation and PII masking

•
Docker and CI/CD

AI contribution: define the churn feature pipeline, compare models, measure ML metrics, analyse errors and feature importance, and build the prediction tool.

Shared Responsibilities

•
Architecture decisions

•
Database and API design

•
MCP workflow decisions

•
AI test-query set

•
Integration and security testing

•
Deployment

•
Documentation

•
Final demonstration

Each major feature has one primary owner, one reviewing member and a shared integration task. Both members should understand the complete end-to-end workflow.




Limitations and Future Extensions

The first release focuses on secure read-only analytics and churn prediction. The following features may be considered after the core system is stable:

•
OAuth identity providers

•
Semantic retrieval for MCP resources

•
Additional databases and ML models

•
Advanced data-drift monitoring

•
Automated offline retraining workflow

•
Multiple service replicas and advanced cloud scaling

•
Approved write-back actions with strong audit and human approval

These extensions are not required for the first working release.




License

Add the project license before public release. For an academic project, the team should confirm the preferred license with the supervisor and verify the licenses of all third-party dependencies.




Project Identity


DataMind MCP is a secure, deployed and evaluated AI analytics system in which an LLM dynamically coordinates controlled MCP tools across hybrid databases and a machine-learning pipeline.

