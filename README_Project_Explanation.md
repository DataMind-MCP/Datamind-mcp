# DataMind MCP

**An AI-powered business analytics assistant that turns natural-language questions into governed, data-backed insights and machine-learning predictions.**

DataMind MCP is a custom-built analytics application that connects an LLM to approved business tools through the **Model Context Protocol (MCP)**. It is designed to retrieve information from multiple data sources, coordinate analytics workflows, invoke a customer-churn prediction model when needed, and present results through an interactive dashboard.

> **Project status:** This README describes the intended architecture and capabilities. Features, model performance, and production readiness should be confirmed through implementation and evaluation.

---

## Table of Contents

- [Overview](#overview)
- [Problem Statement](#problem-statement)
- [Proposed Solution](#proposed-solution)
- [Key Features](#key-features)
- [Example Use Case](#example-use-case)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [MCP Tools](#mcp-tools)
- [Machine Learning Pipeline](#machine-learning-pipeline)
- [Security and Reliability](#security-and-reliability)
- [Potential Use Cases](#potential-use-cases)
- [Evaluation Strategy](#evaluation-strategy)
- [Limitations and Risks](#limitations-and-risks)
- [Project Contribution](#project-contribution)
- [Future Improvements](#future-improvements)

---

## Overview

Businesses often store information across different databases and systems. For example:

- Customer profiles, subscriptions, and payments may be stored in PostgreSQL.
- Login history, purchases, and customer activity may be stored in MongoDB.
- Machine-learning models may be maintained separately.
- Business employees may rely on dashboards and analysts to understand the data.

Answering a question that involves all these sources can require database queries, data processing, model execution, and report preparation.

DataMind MCP aims to bring these activities together through a natural-language interface. Instead of writing SQL or manually combining reports, an employee can ask a business question and let the application coordinate the required tools.

**In one sentence:** DataMind MCP lets users ask business questions in ordinary language and uses AI, approved tools, connected databases, and machine learning to produce useful, data-grounded answers.

## Problem Statement

The project addresses several challenges commonly found in business analytics:

1. **Scattered data:** Relevant information is distributed across multiple databases and systems.
2. **Dependence on technical teams:** Employees often need developers or data analysts to query and combine data.
3. **Limited predefined dashboards:** Traditional dashboards may not answer new or unexpected questions without additional development.
4. **Separate prediction workflows:** Machine-learning predictions may be disconnected from everyday business reporting.
5. **Unsafe direct AI access:** Giving an AI model unrestricted access to databases can create privacy and operational risks.

DataMind MCP is designed to address these challenges through a unified interface, controlled tools, and a coordinated analytics workflow.

## Proposed Solution

DataMind MCP is not a new foundational AI model. It is an AI-powered application built around an existing large language model (LLM).

The LLM interprets the user's request and helps select the tools needed. The application provides the integration layer, database access, machine-learning functionality, security controls, and dashboard.

The intended workflow is:

1. Understand the user's natural-language question.
2. Identify the approved tools required to answer it.
3. Retrieve relevant information from connected data sources.
4. Perform calculations or invoke a machine-learning model when appropriate.
5. Return an answer supported by the retrieved results.
6. Display relevant tables, charts, summaries, and execution status.

The value comes from integrating these capabilities into a controlled workflow—not from claiming that the underlying LLM is inherently more capable than other AI models.

## Key Features

- **Natural-language analytics:** Ask business questions without manually writing database queries.
- **Dynamic tool routing:** Select tools according to the user's request rather than running every tool for every question.
- **Hybrid database integration:** Retrieve structured business data from PostgreSQL and activity data from MongoDB.
- **Customer churn prediction:** Invoke a trained machine-learning model to estimate customer churn risk.
- **Interactive dashboard:** Present summaries, tables, charts, and execution status.
- **Traceable execution:** Show which approved tools were used and the status of their execution.
- **Controlled tool access:** Keep database and analytics operations behind predefined application tools.
- **Evaluation-oriented design:** Measure tool-selection quality and machine-learning performance instead of relying only on subjective demonstrations.

## Example Use Case

A company manager asks:

> “Which enterprise customers are becoming inactive, and which ones are most likely to cancel their subscriptions?”

The system can:

- Retrieve customer and subscription information from PostgreSQL.
- Search customer activity records in MongoDB.
- Combine the relevant information.
- Invoke the churn prediction model.
- Present a summary and a customer-level results table in the dashboard.

The churn result is an estimate based on the available data and model—not proof that a customer will cancel.

## How It Works

### 1. User submits a question

The user enters a natural-language request in the React dashboard.

### 2. The LLM interprets the request

The Node.js host sends the request to the configured LLM API. The model helps determine which approved tools and parameters are relevant.

### 3. The MCP layer connects to tools

The Node.js host uses an MCP client to communicate with the Python FastMCP server. The server exposes controlled analytics tools.

### 4. Data is retrieved

- **PostgreSQL:** Customer details, subscriptions, payments, and spending.
- **MongoDB:** Login events, purchases, support activity, and other flexible activity records.

### 5. Machine learning runs when needed

If the question requires churn analysis, the application invokes the trained model to estimate customer risk.

### 6. Results are presented

The dashboard displays the answer with supporting data, tables, charts, and execution information.

## Architecture

The planned high-level architecture contains these components:

```text
                         ┌──────────────────────┐
                         │        User          │
                         │ Natural-language     │
                         │ business question    │
                         └──────────┬───────────┘
                                    │
                                    ▼
                         ┌──────────────────────┐
                         │    React Dashboard   │
                         │ Chat, tables, charts │
                         └──────────┬───────────┘
                                    │
                                    ▼
                         ┌──────────────────────┐
                         │     Node.js Host     │
                         │ Auth and orchestration│
                         │ LLM integration      │
                         │ MCP client           │
                         └──────────┬───────────┘
                                    │ MCP
                                    ▼
                         ┌──────────────────────┐
                         │ Python FastMCP Server│
                         │ Approved analytics   │
                         │ tools                │
                         └──────┬─────────┬─────┘
                                │         │
                    ┌───────────┘         └───────────┐
                    ▼                                 ▼
          ┌──────────────────┐              ┌──────────────────┐
          │   PostgreSQL     │              │     MongoDB      │
          │ Customer, billing│              │ Activity and     │
          │ and subscription │              │ event records    │
          │ data             │              │                  │
          └──────────────────┘              └──────────────────┘
                                │
                                ▼
                       ┌──────────────────┐
                       │ Churn Prediction │
                       │ ML Model         │
                       └────────┬─────────┘
                                │
                                ▼
                       ┌──────────────────┐
                       │ Analytics Result │
                       │ and Execution    │
                       │ Trace            │
                       └──────────────────┘
```

The LLM does not receive unrestricted database access. It works through the tools exposed by the application and MCP server.

## Technology Stack

| Technology | Responsibility |
|---|---|
| React | User interface and analytics dashboard |
| Node.js | Request handling, authentication, and AI workflow orchestration |
| LLM API | Natural-language understanding and tool selection |
| MCP Client | Connects the Node.js host to the MCP server |
| Python, FastAPI, and FastMCP | Exposes controlled analytics tools |
| PostgreSQL | Structured customer, subscription, and payment data |
| MongoDB | Activity events and flexible records |
| Machine Learning | Customer churn prediction |
| Docker | Packages application components |
| AWS EC2 | Planned application hosting |
| GitHub Actions | Automated checks, builds, and deployment workflows |

## MCP Tools

The Python FastMCP server is intended to expose specific, approved operations. Example tools include:

| Tool | Purpose |
|---|---|
| `get_customer_metrics()` | Retrieve customer and revenue metrics |
| `search_activity_logs()` | Find relevant customer activity |
| `predict_churn()` | Estimate the probability of customer churn |
| `retrieve_domain_context()` | Retrieve approved business rules and definitions |

MCP (Model Context Protocol) provides a standard way for an AI application to discover and invoke tools. MCP itself does not train the churn model, provide the application's intelligence, or guarantee security. Those responsibilities belong to the LLM, application logic, ML pipeline, and security controls.

### Dynamic Tool Routing

Different questions require different tool sequences:

| Example question | Possible tool sequence |
|---|---|
| “What was our revenue last month?” | Customer metrics |
| “Why have these customers become inactive?” | Customer metrics + activity logs |
| “Which inactive customers are likely to leave?” | Customer metrics + activity logs + churn prediction |

The application should select only the tools needed for the request. Since an LLM can misunderstand a question or select an unsuitable tool, routing must be tested with expected tool sequences, parameter validation, error handling, and fallback behavior.

## Machine Learning Pipeline

The primary planned machine-learning use case is **customer churn prediction**.

Candidate models may include:

- Logistic Regression
- Random Forest
- XGBoost

The final model should be selected based on experiments with the chosen dataset. Evaluation may include:

- Precision
- Recall
- F1-score
- ROC-AUC

No prediction accuracy should be claimed before the model has been trained and evaluated. Results should be compared against an appropriate baseline, and the limitations of the dataset should be documented.

## Security and Reliability

Because the application works with business data, security and controlled execution are essential.

Planned safeguards include:

- Least-privilege database accounts.
- Read-only database access for analytics operations where possible.
- Approved, predefined tools instead of unrestricted database access.
- Input and parameter validation.
- Authentication and access controls.
- Error handling and clear execution status.
- Timeouts and limited retries for external services.
- Responses grounded in retrieved data, with unsupported claims rejected or clearly identified.
- Avoiding exposure of sensitive data in logs and user-facing traces.

MCP is a communication protocol, not a security guarantee. Security must be implemented and tested across the complete application.

## Potential Use Cases

The architecture may support several business domains:

### SaaS companies — Customer churn

Combine subscription information and login activity to identify customers whose engagement is declining and estimate churn risk.

### E-commerce — Sales and customer behavior

Analyze changes in customer purchases and activity to help managers understand declining engagement.

### Banking and finance — Operational analytics

Explore approved transaction, customer activity, and account-trend data. Financial-risk applications would require additional validation and controls.

### Enterprise operations — Cross-system reporting

Combine information from different approved systems to investigate operational trends, such as declining business-unit activity and increasing support requests.

These are potential applications, not validated deployments. Customer churn analysis is the recommended first demonstrable use case because it directly connects the planned databases, tool-routing workflow, and ML pipeline.

## Evaluation Strategy

The system should be evaluated through measurable tests.

### Dynamic tool-routing evaluation

Create a test set containing:

- Single-database questions.
- Multi-database questions.
- Questions requiring a churn prediction.
- Ambiguous questions.
- Unsupported questions.

Record the expected tool sequence and compare it with the actual sequence selected by the system.

### Answer-grounding evaluation

Check whether responses are supported by the data returned from tools. Measure unsupported claims and verify that the system handles missing or incomplete data appropriately.

### Machine-learning evaluation

Compare candidate models against a baseline using precision, recall, F1-score, and ROC-AUC. Document the dataset, split strategy, and limitations.

### Reliability evaluation

Test invalid parameters, unavailable databases, LLM API failures, timeouts, and tool errors. Confirm that failures are communicated clearly and do not result in fabricated answers.

## Limitations and Risks

| Risk | Mitigation |
|---|---|
| The AI selects the wrong tool | Test against expected tool sequences and measure selection accuracy |
| The model invents an answer | Ground responses in tool results and reject unsupported claims |
| Churn predictions are inaccurate | Compare models against a baseline and report evaluation metrics honestly |
| Data is unavailable | Use a documented public dataset or clearly labelled synthetic data during development |
| Database access is unsafe | Apply least privilege, read-only access, validation, and access controls |
| LLM API or network failure | Use timeouts, limited retries, and a clearly labelled demo fallback |
| Project scope becomes too large | Build one end-to-end workflow first, then extend it in stages |

A churn probability is an estimate based on the available data and the model's training. It is not a guarantee that a customer will leave.

## Project Contribution

The project's intended contribution is the integration and evaluation of these capabilities in one custom-built system:

1. **Reliable dynamic tool routing:** Evaluate whether the application selects suitable tools for single-database, multi-database, ambiguous, and unsupported questions.
2. **Hybrid analytics and prediction:** Demonstrate a workflow that retrieves information from PostgreSQL and MongoDB and invokes a trained churn model when required.
3. **Traceable and secure execution:** Present the tools used, validated parameters, returned results, and execution errors without exposing private internal reasoning or sensitive information.

The project does not claim to invent AI analytics, MCP, or churn prediction. Its contribution is the particular architecture, integration, and measured implementation of these capabilities.

## Future Improvements

Possible improvements after the core workflow is implemented include:

- Supporting additional databases and business data sources.
- Adding more domain-specific analytics tools.
- Improving tool-routing accuracy through a larger evaluation set.
- Adding configurable business definitions and domain context.
- Improving dashboard filtering and report export.
- Expanding model monitoring and prediction evaluation.
- Strengthening deployment, observability, and access-management features.

---

## Conclusion

DataMind MCP brings together large language models, MCP-based tool integration, hybrid database retrieval, machine-learning prediction, and an interactive dashboard.

Its central workflow is straightforward: a user asks a business question, the AI selects approved tools, the application retrieves relevant information from connected databases, a machine-learning model predicts churn when necessary, and the dashboard presents the results.

The idea overlaps with established analytics products, so its strength must come from a clearly implemented architecture, reliable execution, appropriate security, and honest experimental evaluation.
