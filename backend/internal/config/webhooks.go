package config

// AllowPrivateWebhooks reads FUSION_ALLOW_PRIVATE_WEBHOOKS. It is apart from
// FUSION_ALLOW_PRIVATE_FEEDS because a webhook sends data out: letting feeds
// be pulled from the LAN should not also let anyone with the login make
// refusion post to LAN services. It lives outside Load to keep config.go as
// upstream has it.
func AllowPrivateWebhooks() (bool, error) {
	return getEnvBool("FUSION_ALLOW_PRIVATE_WEBHOOKS", false)
}
