#!/bin/bash
# Start local Laya System 1 Decision Model server
export LAYA_PORT=${LAYA_PORT:-8000}
export LAYA_HOST=${LAYA_HOST:-127.0.0.1}
export HF_TOKEN=${HF_TOKEN:-${hf_token:-""}}

echo "=========================================================="
echo " Starting Laya System 1 Decision Model Server on :$LAYA_PORT"
echo " Non-autoregressive fast reflex engine (~33ms inference)"
echo "=========================================================="

python3 scripts/laya_service.py
