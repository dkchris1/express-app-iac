# Infrastructure (CDK for Terraform)

## Overview

This repository contains infrastructure as code (IaC) defined using CDK for Terraform (TypeScript). It provisions AWS resources required to deploy a containerized application, including ECS Fargate, Application Load Balancer, Route53, HTTPS via ACM, and remote Terraform state using S3 and DynamoDB.

---

## Terraform Remote State (Important)

This project uses a remote backend:

- S3 bucket → stores Terraform state  
- DynamoDB table → prevents concurrent deployments  

### Required setup (one-time)

Create DynamoDB table:

    aws dynamodb create-table \
      --table-name tv-devops-assessment-terraform-locks \
      --attribute-definitions AttributeName=LockID,AttributeType=S \
      --key-schema AttributeName=LockID,KeyType=HASH \
      --billing-mode PAY_PER_REQUEST \
      --region us-east-1

Enable S3 versioning:

    aws s3api put-bucket-versioning \
      --bucket <your-s3-bucket> \
      --versioning-configuration Status=Enabled

---

## Install Dependencies

    cd iac
    npm install

---

## Generate Providers

    npx cdktf get

---

## Deploy Infrastructure

    npx cdktf deploy

When prompted:

    Do you want to migrate state?

Type:

    yes

---

## Destroy Infrastructure

    npx cdktf destroy

---

## CI/CD Deployment

Infrastructure is automatically deployed via GitHub Actions (from the main integration repository).

Workflow:

1. Build Docker image  
2. Push image to Amazon ECR  
3. Run CDKTF deployment  
4. Update ECS service  

Authentication is handled using GitHub OIDC. No AWS credentials are stored.

---

## Required Environment Variables

AWS_REGION  
APP_NAME  
ENVIRONMENT  
ACM_CERTIFICATE_ARN  
CUSTOM_DOMAIN  
TF_STATE_BUCKET  
TF_LOCK_TABLE  
TF_STATE_KEY  

---

## Security

- No hardcoded AWS credentials  
- Uses GitHub OIDC  
- HTTPS enforced via ALB + ACM  
- Terraform state secured with S3 + DynamoDB  

---

## Design Decisions

- CDKTF for TypeScript-based IaC  
- ECS Fargate for serverless container deployment  
- Application Load Balancer for routing and HTTPS termination  
- Remote state (S3 + DynamoDB) for safe Terraform operations  

---

## Notes for Reviewers

This setup is fully portable:

- No AWS credentials required  
- All configuration is externalized  
- Can be deployed into any AWS account  

Public endpoint:

https://api.dkchris.com/health