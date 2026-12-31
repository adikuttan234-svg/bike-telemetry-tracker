@echo off
title Bike Telemetry & Speedometer Server
echo Starting Bike Telemetry Backend + UI on http://localhost:8125 ...
start "" "http://localhost:8125/"
python "%~dp0server.py"
