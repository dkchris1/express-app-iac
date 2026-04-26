import * as dotenv from "dotenv";
import { App, S3Backend, TerraformOutput, TerraformStack } from "cdktf";
import { Construct } from "constructs";

import { AwsProvider } from "./.gen/providers/aws/provider";
import { Vpc } from "./.gen/providers/aws/vpc";
import { Subnet } from "./.gen/providers/aws/subnet";
import { InternetGateway } from "./.gen/providers/aws/internet-gateway";
import { RouteTable } from "./.gen/providers/aws/route-table";
import { Route } from "./.gen/providers/aws/route";
import { RouteTableAssociation } from "./.gen/providers/aws/route-table-association";
import { SecurityGroup } from "./.gen/providers/aws/security-group";
import { EcrRepository } from "./.gen/providers/aws/ecr-repository";
import { CloudwatchLogGroup } from "./.gen/providers/aws/cloudwatch-log-group";
import { IamRole } from "./.gen/providers/aws/iam-role";
import { IamRolePolicyAttachment } from "./.gen/providers/aws/iam-role-policy-attachment";
import { EcsCluster } from "./.gen/providers/aws/ecs-cluster";
import { EcsTaskDefinition } from "./.gen/providers/aws/ecs-task-definition";
import { EcsService } from "./.gen/providers/aws/ecs-service";
import { Lb } from "./.gen/providers/aws/lb";
import { LbTargetGroup } from "./.gen/providers/aws/lb-target-group";
import { LbListener } from "./.gen/providers/aws/lb-listener";

dotenv.config();

const region = process.env.AWS_REGION || "us-east-1";
const appName = process.env.APP_NAME || "tv-devops-assessment";
const environment = process.env.ENVIRONMENT || "dev";
const vpcCidr = process.env.VPC_CIDR || "10.0.0.0/16";
const containerPort = Number(process.env.CONTAINER_PORT || 3000);
const desiredCount = Number(process.env.DESIRED_COUNT || 1);
const imageTag = process.env.IMAGE_TAG || "latest";
const certificateArn = process.env.ACM_CERTIFICATE_ARN;
const customDomain = process.env.CUSTOM_DOMAIN || "api.dkchris.com";

const stateBucket = process.env.TF_STATE_BUCKET || "makasiw7backet";
const stateKey =
  process.env.TF_STATE_KEY || "tv-devops-assessment/dev/terraform.tfstate";
const lockTable =
  process.env.TF_LOCK_TABLE || "tv-devops-assessment-terraform-locks";

if (!certificateArn) {
  throw new Error(
    "ACM_CERTIFICATE_ARN is required for HTTPS listener configuration."
  );
}

class DevOpsAssessmentStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    new S3Backend(this, {
      bucket: stateBucket,
      key: stateKey,
      region,
      dynamodbTable: lockTable,
      encrypt: true,
    });

    new AwsProvider(this, "aws", {
      region,
    });

    const namePrefix = `${appName}-${environment}`;

    const commonTags = {
      Application: appName,
      Environment: environment,
      ManagedBy: "CDKTF",
    };

    const vpc = new Vpc(this, "vpc", {
      cidrBlock: vpcCidr,
      enableDnsHostnames: true,
      enableDnsSupport: true,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-vpc`,
      },
    });

    const igw = new InternetGateway(this, "internet-gateway", {
      vpcId: vpc.id,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-igw`,
      },
    });

    const subnetA = new Subnet(this, "public-subnet-a", {
      vpcId: vpc.id,
      cidrBlock: "10.0.1.0/24",
      availabilityZone: `${region}a`,
      mapPublicIpOnLaunch: true,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-public-a`,
      },
    });

    const subnetB = new Subnet(this, "public-subnet-b", {
      vpcId: vpc.id,
      cidrBlock: "10.0.2.0/24",
      availabilityZone: `${region}b`,
      mapPublicIpOnLaunch: true,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-public-b`,
      },
    });

    const routeTable = new RouteTable(this, "public-route-table", {
      vpcId: vpc.id,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-public-rt`,
      },
    });

    new Route(this, "default-route", {
      routeTableId: routeTable.id,
      destinationCidrBlock: "0.0.0.0/0",
      gatewayId: igw.id,
    });

    new RouteTableAssociation(this, "subnet-a-association", {
      subnetId: subnetA.id,
      routeTableId: routeTable.id,
    });

    new RouteTableAssociation(this, "subnet-b-association", {
      subnetId: subnetB.id,
      routeTableId: routeTable.id,
    });

    const albSg = new SecurityGroup(this, "alb-security-group", {
      name: `${namePrefix}-alb-sg`,
      description: "Allow HTTP traffic to the load balancer",
      vpcId: vpc.id,
      ingress: [
        {
          fromPort: 80,
          toPort: 80,
          protocol: "tcp",
          cidrBlocks: ["0.0.0.0/0"],
        },
        {
          fromPort: 443,
          toPort: 443,
          protocol: "tcp",
          cidrBlocks: ["0.0.0.0/0"],
        },
      ],
      egress: [
        {
          fromPort: 0,
          toPort: 0,
          protocol: "-1",
          cidrBlocks: ["0.0.0.0/0"],
        },
      ],
      tags: {
        ...commonTags,
        Name: `${namePrefix}-alb-sg`,
      },
    });

    const appSg = new SecurityGroup(this, "app-security-group", {
      name: `${namePrefix}-app-sg`,
      description: "Allow traffic from ALB to ECS tasks",
      vpcId: vpc.id,
      ingress: [
        {
          fromPort: containerPort,
          toPort: containerPort,
          protocol: "tcp",
          securityGroups: [albSg.id],
        },
      ],
      egress: [
        {
          fromPort: 0,
          toPort: 0,
          protocol: "-1",
          cidrBlocks: ["0.0.0.0/0"],
        },
      ],
      tags: {
        ...commonTags,
        Name: `${namePrefix}-app-sg`,
      },
    });

    const ecrRepo = new EcrRepository(this, "ecr-repository", {
      name: namePrefix,
      imageScanningConfiguration: {
        scanOnPush: true,
      },
      forceDelete: true,
      tags: {
        ...commonTags,
        Name: `${namePrefix}-ecr`,
      },
    });

    const logGroup = new CloudwatchLogGroup(this, "log-group", {
      name: `/ecs/${namePrefix}`,
      retentionInDays: 7,
      tags: commonTags,
    });

    const executionRole = new IamRole(this, "ecs-execution-role", {
      name: `${namePrefix}-ecs-execution-role`,
      assumeRolePolicy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: {
              Service: "ecs-tasks.amazonaws.com",
            },
            Action: "sts:AssumeRole",
          },
        ],
      }),
      tags: commonTags,
    });

    new IamRolePolicyAttachment(this, "ecs-execution-role-policy", {
      role: executionRole.name,
      policyArn:
        "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy",
    });

    const taskRole = new IamRole(this, "ecs-task-role", {
      name: `${namePrefix}-ecs-task-role`,
      assumeRolePolicy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: {
              Service: "ecs-tasks.amazonaws.com",
            },
            Action: "sts:AssumeRole",
          },
        ],
      }),
      tags: commonTags,
    });

    const cluster = new EcsCluster(this, "ecs-cluster", {
      name: `${namePrefix}-cluster`,
      tags: commonTags,
    });

    const alb = new Lb(this, "application-load-balancer", {
      name: `${namePrefix}-alb`,
      loadBalancerType: "application",
      securityGroups: [albSg.id],
      subnets: [subnetA.id, subnetB.id],
      tags: {
        ...commonTags,
        Name: `${namePrefix}-alb`,
      },
    });

    const targetGroup = new LbTargetGroup(this, "target-group", {
      name: `${namePrefix}-tg`,
      port: containerPort,
      protocol: "HTTP",
      vpcId: vpc.id,
      targetType: "ip",
      healthCheck: {
        path: "/health",
        matcher: "200",
        interval: 30,
        timeout: 5,
        healthyThreshold: 2,
        unhealthyThreshold: 3,
      },
      tags: {
        ...commonTags,
        Name: `${namePrefix}-tg`,
      },
    });

    new LbListener(this, "http-listener", {
      loadBalancerArn: alb.arn,
      port: 80,
      protocol: "HTTP",
      defaultAction: [
        {
          type: "redirect",
          redirect: {
            port: "443",
            protocol: "HTTPS",
            statusCode: "HTTP_301",
          },
        },
      ],
    });

    const httpsListener = new LbListener(this, "https-listener", {
      loadBalancerArn: alb.arn,
      port: 443,
      protocol: "HTTPS",
      sslPolicy: "ELBSecurityPolicy-2016-08",
      certificateArn,
      defaultAction: [
        {
          type: "forward",
          targetGroupArn: targetGroup.arn,
        },
      ],
    });

    const taskDefinition = new EcsTaskDefinition(this, "task-definition", {
      family: `${namePrefix}-task`,
      requiresCompatibilities: ["FARGATE"],
      networkMode: "awsvpc",
      cpu: "256",
      memory: "512",
      executionRoleArn: executionRole.arn,
      taskRoleArn: taskRole.arn,
      containerDefinitions: JSON.stringify([
        {
          name: appName,
          image: `${ecrRepo.repositoryUrl}:${imageTag}`,
          essential: true,
          portMappings: [
            {
              containerPort,
              protocol: "tcp",
            },
          ],
          logConfiguration: {
            logDriver: "awslogs",
            options: {
              "awslogs-group": logGroup.name,
              "awslogs-region": region,
              "awslogs-stream-prefix": appName,
            },
          },
        },
      ]),
      tags: commonTags,
    });

    new EcsService(this, "ecs-service", {
      name: `${namePrefix}-service`,
      cluster: cluster.id,
      taskDefinition: taskDefinition.arn,
      desiredCount,
      launchType: "FARGATE",
      networkConfiguration: {
        subnets: [subnetA.id, subnetB.id],
        securityGroups: [appSg.id],
        assignPublicIp: true,
      },
      loadBalancer: [
        {
          targetGroupArn: targetGroup.arn,
          containerName: appName,
          containerPort,
        },
      ],
      dependsOn: [httpsListener],
      tags: commonTags,
    });

    new TerraformOutput(this, "ecr_repository_url", {
      value: ecrRepo.repositoryUrl,
    });

    new TerraformOutput(this, "load_balancer_dns", {
      value: alb.dnsName,
    });

    new TerraformOutput(this, "application_url", {
      value: `https://${customDomain}`,
    });

    new TerraformOutput(this, "health_endpoint", {
      value: `https://${customDomain}/health`,
    });
  }
}

const app = new App();
new DevOpsAssessmentStack(app, `${appName}-${environment}`);
app.synth();