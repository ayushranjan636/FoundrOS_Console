FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY docker-entrypoint.sh .
RUN chmod +x docker-entrypoint.sh && mkdir -p data/generated data/uploads
EXPOSE 8000
ENTRYPOINT ["./docker-entrypoint.sh"]
