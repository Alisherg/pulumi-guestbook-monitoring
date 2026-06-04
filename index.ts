import * as pulumi from "@pulumi/pulumi";
import * as k8s from "@pulumi/kubernetes";

const config = new pulumi.Config();

const guestbookNamespaceName = "guestbook";
const monitoringNamespaceName = "monitoring";
const grafanaSvcType = config.get("grafanaServiceType") ?? "NodePort";
const grafanaNodePortValue = config.getNumber("grafanaNodePort") ?? 32000;
const grafanaAdminUser = config.get("grafanaAdminUser") ?? "admin";
const grafanaAdminPasswordValue = config.getSecret("grafanaAdminPassword") ?? pulumi.secret("admin");
const frontendReplicaCount = config.getNumber("frontendReplicas") ?? 3;
const stackChartVersion = config.get("kubePrometheusStackChartVersion") ?? "86.1.0";

if (grafanaSvcType !== "NodePort" && grafanaSvcType !== "LoadBalancer") {
  throw new Error("grafanaServiceType must be NodePort or LoadBalancer");
}

if (grafanaSvcType === "NodePort" && (grafanaNodePortValue < 30000 || grafanaNodePortValue > 32767)) {
  throw new Error("grafanaNodePort must be between 30000 and 32767");
}

const managedLabels = {
  "app.kubernetes.io/part-of": "guestbook",
  "app.kubernetes.io/managed-by": "pulumi",
};

const selector = (name: string, component: string): Record<string, string> => ({
  "app.kubernetes.io/name": name,
  "app.kubernetes.io/component": component,
});

const labels = (name: string, component: string): Record<string, string> => ({
  ...managedLabels,
  ...selector(name, component),
});

const guestbookNamespace = new k8s.core.v1.Namespace("guestbook-namespace", {
  metadata: {
    name: guestbookNamespaceName,
    labels: {
      "app.kubernetes.io/name": guestbookNamespaceName,
      "app.kubernetes.io/managed-by": "pulumi",
    },
  },
});

const monitoringNamespace = new k8s.core.v1.Namespace("monitoring-namespace", {
  metadata: {
    name: monitoringNamespaceName,
    labels: {
      "app.kubernetes.io/name": monitoringNamespaceName,
      "app.kubernetes.io/managed-by": "pulumi",
    },
  },
});

const redisLeaderSelector = selector("redis", "leader");
const redisLeaderLabels = labels("redis", "leader");

const redisLeaderDeployment = new k8s.apps.v1.Deployment("redis-leader", {
  metadata: {
    name: "redis-leader",
    namespace: guestbookNamespace.metadata.name,
    labels: redisLeaderLabels,
  },
  spec: {
    replicas: 1,
    selector: { matchLabels: redisLeaderSelector },
    template: {
      metadata: { labels: redisLeaderLabels },
      spec: {
        containers: [{
          name: "redis-leader",
          image: "redis:7.2-alpine",
          imagePullPolicy: "IfNotPresent",
          ports: [{ name: "redis", containerPort: 6379 }],
          readinessProbe: {
            tcpSocket: { port: 6379 },
            initialDelaySeconds: 5,
            periodSeconds: 10,
          },
          livenessProbe: {
            tcpSocket: { port: 6379 },
            initialDelaySeconds: 15,
            periodSeconds: 20,
          },
          resources: {
            requests: { cpu: "100m", memory: "128Mi" },
            limits: { cpu: "250m", memory: "256Mi" },
          },
        }],
      },
    },
  },
}, { dependsOn: guestbookNamespace });

new k8s.core.v1.Service("redis-leader", {
  metadata: {
    name: "redis-leader",
    namespace: guestbookNamespace.metadata.name,
    labels: redisLeaderLabels,
  },
  spec: {
    ports: [{ name: "redis", port: 6379, targetPort: 6379 }],
    selector: redisLeaderSelector,
  },
}, { dependsOn: redisLeaderDeployment });

const redisReplicaSelector = selector("redis", "replica");
const redisReplicaLabels = labels("redis", "replica");

const redisReplicaDeployment = new k8s.apps.v1.Deployment("redis-replica", {
  metadata: {
    name: "redis-replica",
    namespace: guestbookNamespace.metadata.name,
    labels: redisReplicaLabels,
  },
  spec: {
    replicas: 2,
    selector: { matchLabels: redisReplicaSelector },
    template: {
      metadata: { labels: redisReplicaLabels },
      spec: {
        containers: [{
          name: "redis-replica",
          image: "pulumi/guestbook-redis-replica",
          imagePullPolicy: "IfNotPresent",
          env: [{ name: "GET_HOSTS_FROM", value: "dns" }],
          ports: [{ name: "redis", containerPort: 6379 }],
          readinessProbe: {
            tcpSocket: { port: 6379 },
            initialDelaySeconds: 5,
            periodSeconds: 10,
          },
          livenessProbe: {
            tcpSocket: { port: 6379 },
            initialDelaySeconds: 15,
            periodSeconds: 20,
          },
          resources: {
            requests: { cpu: "100m", memory: "128Mi" },
            limits: { cpu: "250m", memory: "256Mi" },
          },
        }],
      },
    },
  },
}, { dependsOn: guestbookNamespace });

new k8s.core.v1.Service("redis-replica", {
  metadata: {
    name: "redis-replica",
    namespace: guestbookNamespace.metadata.name,
    labels: redisReplicaLabels,
  },
  spec: {
    ports: [{ name: "redis", port: 6379, targetPort: 6379 }],
    selector: redisReplicaSelector,
  },
}, { dependsOn: redisReplicaDeployment });

const frontendSelector = selector("frontend", "web");
const frontendLabels = labels("frontend", "web");

const frontendDeployment = new k8s.apps.v1.Deployment("frontend", {
  metadata: {
    name: "frontend",
    namespace: guestbookNamespace.metadata.name,
    labels: frontendLabels,
  },
  spec: {
    replicas: frontendReplicaCount,
    selector: { matchLabels: frontendSelector },
    template: {
      metadata: { labels: frontendLabels },
      spec: {
        containers: [{
          name: "frontend",
          image: "pulumi/guestbook-php-redis",
          imagePullPolicy: "IfNotPresent",
          env: [{ name: "GET_HOSTS_FROM", value: "dns" }],
          ports: [{ name: "http", containerPort: 80 }],
          readinessProbe: {
            httpGet: { path: "/", port: 80 },
            initialDelaySeconds: 10,
            periodSeconds: 10,
          },
          livenessProbe: {
            httpGet: { path: "/", port: 80 },
            initialDelaySeconds: 30,
            periodSeconds: 20,
          },
          resources: {
            requests: { cpu: "100m", memory: "128Mi" },
            limits: { cpu: "500m", memory: "256Mi" },
          },
        }],
      },
    },
  },
}, { dependsOn: guestbookNamespace });

new k8s.core.v1.Service("frontend", {
  metadata: {
    name: "frontend",
    namespace: guestbookNamespace.metadata.name,
    labels: frontendLabels,
  },
  spec: {
    type: "ClusterIP",
    ports: [{ name: "http", port: 80, targetPort: 80 }],
    selector: frontendSelector,
  },
}, { dependsOn: frontendDeployment });

const datasource = {
  type: "prometheus",
  uid: "prometheus",
};

const guestbookDashboard = {
  uid: "guestbook-workload",
  title: "Guestbook Workload",
  tags: ["guestbook", "kubernetes"],
  timezone: "browser",
  schemaVersion: 39,
  version: 1,
  refresh: "30s",
  panels: [
    {
      id: 1,
      title: "Ready pods",
      type: "stat",
      datasource,
      gridPos: { h: 6, w: 8, x: 0, y: 0 },
      targets: [{
        expr: "sum(kube_pod_status_ready{namespace=\"guestbook\", condition=\"true\"})",
        refId: "A",
      }],
      options: {
        reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false },
        colorMode: "value",
        graphMode: "area",
      },
    },
    {
      id: 2,
      title: "Frontend endpoints",
      type: "stat",
      datasource,
      gridPos: { h: 6, w: 8, x: 8, y: 0 },
      targets: [{
        expr: "sum(kube_endpoint_address_available{namespace=\"guestbook\", endpoint=\"frontend\"})",
        refId: "A",
      }],
      options: {
        reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false },
        colorMode: "value",
        graphMode: "area",
      },
    },
    {
      id: 3,
      title: "Container restarts",
      type: "stat",
      datasource,
      gridPos: { h: 6, w: 8, x: 16, y: 0 },
      targets: [{
        expr: "sum(increase(kube_pod_container_status_restarts_total{namespace=\"guestbook\"}[30m]))",
        refId: "A",
      }],
      options: {
        reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false },
        colorMode: "value",
        graphMode: "area",
      },
    },
    {
      id: 4,
      title: "CPU usage",
      type: "timeseries",
      datasource,
      gridPos: { h: 8, w: 12, x: 0, y: 6 },
      targets: [{
        expr: "sum by (pod) (rate(container_cpu_usage_seconds_total{namespace=\"guestbook\", container!=\"\", image!=\"\", pod!=\"\"}[5m]))",
        legendFormat: "{{pod}}",
        refId: "A",
      }],
      fieldConfig: {
        defaults: { unit: "cores" },
        overrides: [],
      },
    },
    {
      id: 5,
      title: "Memory usage",
      type: "timeseries",
      datasource,
      gridPos: { h: 8, w: 12, x: 12, y: 6 },
      targets: [{
        expr: "sum by (pod) (container_memory_working_set_bytes{namespace=\"guestbook\", container!=\"\", image!=\"\", pod!=\"\"})",
        legendFormat: "{{pod}}",
        refId: "A",
      }],
      fieldConfig: {
        defaults: { unit: "bytes" },
        overrides: [],
      },
    },
    {
      id: 6,
      title: "Pod readiness",
      type: "timeseries",
      datasource,
      gridPos: { h: 8, w: 12, x: 0, y: 14 },
      targets: [{
        expr: "kube_pod_status_ready{namespace=\"guestbook\", condition=\"true\"}",
        legendFormat: "{{pod}}",
        refId: "A",
      }],
    },
    {
      id: 7,
      title: "Restarts by pod",
      type: "timeseries",
      datasource,
      gridPos: { h: 8, w: 12, x: 12, y: 14 },
      targets: [{
        expr: "sum by (pod) (increase(kube_pod_container_status_restarts_total{namespace=\"guestbook\"}[1h]))",
        legendFormat: "{{pod}}",
        refId: "A",
      }],
    },
  ],
};

const dashboard = new k8s.core.v1.ConfigMap("guestbook-dashboard", {
  metadata: {
    name: "guestbook-dashboard",
    namespace: monitoringNamespace.metadata.name,
    labels: {
      grafana_dashboard: "1",
    },
  },
  data: {
    "guestbook-dashboard.json": JSON.stringify(guestbookDashboard, null, 2),
  },
}, { dependsOn: monitoringNamespace });

const grafanaService = grafanaSvcType === "NodePort"
  ? { type: "NodePort", nodePort: grafanaNodePortValue }
  : { type: "LoadBalancer" };

new k8s.helm.v3.Release("kube-prometheus-stack", {
  name: "kube-prometheus-stack",
  chart: "kube-prometheus-stack",
  version: stackChartVersion,
  namespace: monitoringNamespace.metadata.name,
  repositoryOpts: {
    repo: "https://prometheus-community.github.io/helm-charts",
  },
  values: {
    alertmanager: {
      enabled: false,
    },
    kubeControllerManager: {
      enabled: false,
    },
    kubeEtcd: {
      enabled: false,
    },
    kubeScheduler: {
      enabled: false,
    },
    grafana: {
      fullnameOverride: "grafana",
      adminUser: grafanaAdminUser,
      adminPassword: grafanaAdminPasswordValue,
      defaultDashboardsEnabled: true,
      service: grafanaService,
      sidecar: {
        dashboards: {
          enabled: true,
          label: "grafana_dashboard",
          searchNamespace: monitoringNamespaceName,
          provider: {
            allowUiUpdates: true,
          },
        },
        datasources: {
          enabled: true,
          defaultDatasourceEnabled: true,
        },
      },
    },
    prometheus: {
      service: {
        type: "ClusterIP",
      },
      prometheusSpec: {
        podMonitorNamespaceSelector: {},
        podMonitorSelectorNilUsesHelmValues: false,
        serviceMonitorNamespaceSelector: {},
        serviceMonitorSelectorNilUsesHelmValues: false,
        ruleNamespaceSelector: {},
        ruleSelectorNilUsesHelmValues: false,
        retention: "2d",
        resources: {
          requests: { cpu: "200m", memory: "512Mi" },
          limits: { cpu: "1000m", memory: "1Gi" },
        },
      },
    },
  },
}, {
  dependsOn: [
    dashboard,
    frontendDeployment,
    redisLeaderDeployment,
    redisReplicaDeployment,
  ],
});

export const grafanaAdminUsername = grafanaAdminUser;
export const grafanaAdminPassword = grafanaAdminPasswordValue;
export const grafanaServiceName = "grafana";
export const grafanaServiceType = grafanaSvcType;
export const grafanaNodePort = grafanaSvcType === "NodePort" ? grafanaNodePortValue : undefined;
export const grafanaNodePortUrl = grafanaSvcType === "NodePort" ? `http://localhost:${grafanaNodePortValue}` : undefined;
export const grafanaLoadBalancerLookup = grafanaSvcType === "LoadBalancer"
  ? "kubectl -n monitoring get svc grafana -o jsonpath='http://{.status.loadBalancer.ingress[0].ip}'"
  : undefined;
export const grafanaPortForwardCommand = "kubectl -n monitoring port-forward svc/grafana 3000:80";
export const guestbookPortForwardCommand = "kubectl -n guestbook port-forward svc/frontend 8080:80";
