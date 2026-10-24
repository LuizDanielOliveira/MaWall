type Translator = (key: string, options?: Record<string, unknown>) => string;

const capabilityLabelKeys: Record<string, string> = {
  "ai.requests.month": "commercial.subscription.capabilities.aiRequests",
  "branches.max": "commercial.subscription.capabilities.branches",
  "users.max": "commercial.subscription.capabilities.users",
  "feature.advanced_reports": "commercial.subscription.capabilities.advancedReports",
  "feature.autopilot": "commercial.subscription.capabilities.autopilot",
  "feature.delivery": "nav.delivery.label",
  "feature.public_api": "commercial.subscription.capabilities.publicApi",
  "feature.sinapse": "commercial.subscription.capabilities.sinapse",
  "partner_api.applications.max": "commercial.subscription.capabilities.partnerApps",
  "partner_api.credentials.max": "commercial.subscription.capabilities.partnerCredentials",
  "pos.core": "nav.cash.label",
  "webhooks.endpoints.max": "commercial.subscription.capabilities.webhookEndpoints",
  "ai.cost.daily.cents": "commercial.subscription.capabilities.aiDailyBudget",
  "ai.requests.monthly": "commercial.subscription.capabilities.aiRequests",
  "ai.recommendations.monthly": "commercial.subscription.capabilities.aiRecommendations",
  "ai.executions.monthly": "commercial.subscription.capabilities.aiExecutions",
  "integrations.connections.max": "commercial.subscription.capabilities.integrationConnections",
  "partner_api.requests.monthly": "commercial.subscription.capabilities.partnerApiRequests",
  "webhooks.deliveries.monthly": "commercial.subscription.capabilities.webhookDeliveries",
  "impact.analytics": "commercial.subscription.capabilities.impactAnalytics",
  "fiscal.mirror": "commercial.subscription.capabilities.fiscalMirror",
  "onboarding.guided": "commercial.subscription.capabilities.guidedOnboarding",
};

export function capabilityLabel(t: Translator, value: string) {
  const key = capabilityLabelKeys[value];
  return key ? t(key) : value.replaceAll(".", " · ");
}
