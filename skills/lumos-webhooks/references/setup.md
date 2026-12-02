# Setting Up Lumos Webhooks

## Prerequisites

- The Admin role in Lumos, or a custom role that can manage webhooks
- A publicly reachable **HTTPS** endpoint. Plain HTTP and private addresses are rejected, and
  redirects fail the delivery, so give Lumos the final URL. Locally, use
  `npx hookdeck-cli listen 3000 lumos --path /webhooks/lumos`.

## Create the Webhook

1. Go to **Settings > Webhooks** (in the **Dev Tools** section of the Settings menu).
2. Click **Add Webhook** and choose the type: SIEM, Provisioning or Deprovisioning.
3. Enter a **Name**, an optional **Description**, and the **Endpoint URL**.
4. Optional: under **Custom Headers**, add a credential your endpoint expects, for example
   `Authorization: Bearer <random-value>` or `X-Api-Key: <random-value>`.
5. Click **Save**.

## Copy the Signing Secret

Open the saved webhook and click the copy icon (**Copy Signing Secret**) next to
**Test Webhook**. Admins, Read Only Admins and custom roles that can view webhooks can copy it.
Each webhook has its own secret; rotate it by issuing a new one on the webhook settings page,
and update your receiver at the same time.

```bash
LUMOS_WEBHOOK_SIGNING_SECRET=<copied secret>
# Only if you added a custom header:
LUMOS_WEBHOOK_HEADER=Authorization
LUMOS_WEBHOOK_SECRET="Bearer <random-value>"   # the exact, whole value
```

## Put It to Work

- **SIEM:** open SIEM settings, choose the webhook in the dropdown and click **Save**. Every new
  Activity Log entry is then sent to it.
- **Provisioning:** in an AppStore app's **Settings**, find **Provisioning**, click **Add Step**,
  choose **Run Webhook** and select the webhook. Use an app-level or permission-level webhook as
  Lumos's Provisioning Webhooks page describes.
- **Deprovisioning:** add a **Run Webhook** step under the app's **Deprovisioning** section, choose
  **Webhook** as an access review's default removal method, or choose **Run Webhook** in an
  inactivity workflow's **Remove** section.

## Test

**Test Webhook** sends a sample body for the webhook's type, with your custom headers. You can
edit it (it must stay valid JSON). Lumos signs test requests **only after the webhook is saved**,
so save, reopen and then test your signature check. Lumos shows **Success!** with the result it
read from your reply, or an error with the reason.
