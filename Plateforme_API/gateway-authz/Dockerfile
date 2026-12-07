FROM python:3.13-slim
WORKDIR /app
COPY gateway-authz/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common /app/common
COPY gateway-authz/app.py .
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
