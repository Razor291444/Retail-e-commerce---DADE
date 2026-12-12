FROM python:3.13-slim
WORKDIR /app
COPY auth-service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY auth-service/app.py ./app.py
COPY common ./common
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
