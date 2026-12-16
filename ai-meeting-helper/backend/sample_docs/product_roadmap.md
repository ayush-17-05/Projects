# NexusOps Q3 Product Roadmap & Launch Plan

## Overview
NexusOps is an internal developer platform launching Beta on November 15, 2026. The primary goal for Q3 is reducing microservice onboarding time from 4 days to under 45 minutes.

## Key Milestones
- **Milestone 1 (Oct 10):** Self-service Kubernetes namespace provisioning with automated RBAC policies.
- **Milestone 2 (Oct 28):** Unified observability dashboard combining Prometheus metrics and OpenTelemetry traces.
- **Milestone 3 (Nov 15):** Production Beta release for 120 engineers across Payments and Core Platform teams.

## Pricing & Resource Quotas
- Standard team tier includes 16 vCPU, 64 GB RAM, and 500 GB NVMe storage per environment.
- Production GPU clusters require VP of Engineering approval and are capped at 4 NVIDIA L4 nodes per team.

## Known Risks & Owners
- **SSO Token Expiry Bug:** Engineering lead Priya Nair owns the OIDC refresh fix (target: Oct 18).
- **Cold-Start Latency:** Target p95 API latency under 220ms; currently measuring 310ms on staging due to uncached service discovery lookups.
