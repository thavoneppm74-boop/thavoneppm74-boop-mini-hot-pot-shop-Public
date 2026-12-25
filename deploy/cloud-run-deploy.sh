#!/usr/bin/env bash
set -euo pipefail

# Run this script using the project Owner Google account (designingwebappsalls@gmail.com)
# on a machine with gcloud CLI installed and authenticated.

PROJECT_ID="${PROJECT_ID:-mini-hot-pot-shop}"
REGION="${REGION:-asia-northeast1}"
SERVICE_NAME="${SERVICE_NAME:-mini-hot-pot-backend}"
ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-}"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "ERROR: gcloud CLI is not installed. Install Google Cloud SDK first." >&2
  exit 1
fi

echo "1) Setting active project to: ${PROJECT_ID}"
gcloud config set project "${PROJECT_ID}"

echo "2) Enabling required Google Cloud APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com

echo "3) Checking GEMINI_API_KEY in Google Secret Manager..."
if ! gcloud secrets describe GEMINI_API_KEY >/dev/null 2>&1; then
  read -rsp "Enter GEMINI_API_KEY to store in Secret Manager (hidden): " GEMINI_KEY_INPUT
  echo ""
  if [[ -z "${GEMINI_KEY_INPUT}" ]]; then
    echo "ERROR: GEMINI_API_KEY cannot be empty." >&2
    exit 1
  fi
  printf '%s' "${GEMINI_KEY_INPUT}" | gcloud secrets create GEMINI_API_KEY --data-file=-
  unset GEMINI_KEY_INPUT
else
  echo "   Secret GEMINI_API_KEY already exists in Secret Manager."
fi

PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"
COMPUTE_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
echo "4) Granting Cloud Run runtime access to secret GEMINI_API_KEY..."
gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
  --member="serviceAccount:${COMPUTE_SA}" \
  --role="roles/secretmanager.secretAccessor" >/dev/null

ENV_VARS="NODE_ENV=production,FIREBASE_PROJECT_ID=${PROJECT_ID},REQUIRE_FIREBASE_AUTH=true"
if [[ -n "${ALLOWED_ORIGINS}" ]]; then
  ENV_VARS="${ENV_VARS},ALLOWED_ORIGINS=${ALLOWED_ORIGINS}"
fi

echo "5) Deploying ${SERVICE_NAME} to Cloud Run (${REGION})..."
gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --timeout 3600 \
  --session-affinity \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --set-env-vars "${ENV_VARS}"

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format='value(status.url)')"
echo ""
echo "Deployed HTTPS URL: ${SERVICE_URL}"
echo "6) Verifying ${SERVICE_URL}/api/voice/health ..."
curl -fsS "${SERVICE_URL}/api/voice/health"
echo ""
echo "Done! Add this host to Firebase Console > Authentication > Authorized domains:"
echo "  ${SERVICE_URL#https://}"
echo "And configure the Windows app with:"
echo "  MINI_HOT_POT_BACKEND_URL=${SERVICE_URL}"
