# Pulumi Guestbook Monitoring

Deploys the Kubernetes Guestbook app with Prometheus and Grafana on a local Kubernetes cluster.

## Prerequisites

- Node.js 20 or newer
- Pulumi
- kubectl
- kind or minikube
- Helm is not required locally; Pulumi installs the Helm chart through the Kubernetes provider.

## Local Cluster

kind:

```sh
kind create cluster --name guestbook-monitoring --config kind.yaml
kubectl config use-context kind-guestbook-monitoring
```

minikube:

```sh
minikube start
kubectl config use-context minikube
```

## Deploy

```sh
npm install
pulumi stack init dev
pulumi up
```

Optional settings:

```sh
pulumi config set grafanaServiceType NodePort
pulumi config set grafanaNodePort 32000
pulumi config set --secret grafanaAdminPassword 'change-me'
```

`grafanaServiceType` supports `NodePort` and `LoadBalancer`. NodePort is the default. The included kind config maps port `32000` to localhost, and the port-forward output is reliable on both kind and minikube.

## Access Grafana

Use the Pulumi outputs after `pulumi up`:

```sh
pulumi stack output grafanaAdminUsername
pulumi stack output grafanaAdminPassword --show-secrets
pulumi stack output grafanaPortForwardCommand
```

Port-forward:

```sh
kubectl -n monitoring port-forward svc/grafana 3000:80
```

Open:

```sh
open http://localhost:3000
```

The default username is `admin`. If no secret password is configured, the local default is `admin`.

## Verify

```sh
kubectl get pods -n guestbook
kubectl get pods -n monitoring
kubectl get svc -n monitoring
kubectl -n monitoring port-forward svc/grafana 3000:80
```

In Grafana:

- Log in with the Pulumi output values.
- Open Connections, then Data sources, and test the Prometheus datasource.
- Open Dashboards and find `Guestbook Workload`.
- Confirm pod readiness, CPU, memory, restarts, and frontend endpoint panels return data.

Prometheus can also be checked directly:

```sh
kubectl -n monitoring port-forward svc/kube-prometheus-stack-prometheus 9090:9090
```

Open `http://localhost:9090` and run:

```promql
kube_pod_status_ready{namespace="guestbook"}
sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="guestbook", container!="", image!="", pod!=""}[5m]))
sum by (pod) (container_memory_working_set_bytes{namespace="guestbook", container!="", image!="", pod!=""})
sum by (pod) (increase(kube_pod_container_status_restarts_total{namespace="guestbook"}[1h]))
```

## Guestbook

The Guestbook frontend is deployed as a ClusterIP service. Use port-forwarding for local access:

```sh
kubectl -n guestbook port-forward svc/frontend 8080:80
open http://localhost:8080
```

## Architecture

- `guestbook` namespace: Redis leader, Redis replicas, and PHP frontend.
- `monitoring` namespace: kube-prometheus-stack with Prometheus, Grafana, kube-state-metrics, and node exporter.
- Prometheus scrapes Kubernetes control plane, kubelet, cAdvisor, and kube-state-metrics targets from the chart.
- Grafana uses Prometheus as the default datasource and loads the Guestbook dashboard from a ConfigMap.

## Notes

- The stock Guestbook containers do not expose Prometheus application metrics.
- Monitoring is based on Kubernetes workload and resource metrics: readiness, CPU, memory, restarts, and service endpoints.
- Request counters, latency, and business-level metrics would need an instrumented `/metrics` endpoint or an exporter.
- `kubeControllerManager`, `kubeScheduler`, and `kubeEtcd` scraping are disabled because those endpoints are commonly unavailable in kind and minikube.

## Cleanup

```sh
pulumi destroy
```

Delete the local cluster when finished.

kind:

```sh
kind delete cluster --name guestbook-monitoring
```

minikube:

```sh
minikube delete
```
