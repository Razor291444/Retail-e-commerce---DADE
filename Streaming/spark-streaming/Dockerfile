FROM apache/spark:3.5.3-python3
USER root

# Connecteur Kafka pour Spark : téléchargé une seule fois, au build
ADD --chmod=644 https://repo1.maven.org/maven2/org/apache/spark/spark-sql-kafka-0-10_2.12/3.5.3/spark-sql-kafka-0-10_2.12-3.5.3.jar /opt/spark/jars/
ADD --chmod=644 https://repo1.maven.org/maven2/org/apache/spark/spark-token-provider-kafka-0-10_2.12/3.5.3/spark-token-provider-kafka-0-10_2.12-3.5.3.jar /opt/spark/jars/
ADD --chmod=644 https://repo1.maven.org/maven2/org/apache/kafka/kafka-clients/3.4.1/kafka-clients-3.4.1.jar /opt/spark/jars/
ADD --chmod=644 https://repo1.maven.org/maven2/org/apache/commons/commons-pool2/2.11.1/commons-pool2-2.11.1.jar /opt/spark/jars/

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt
COPY sales_stream.py /app/sales_stream.py
COPY alert_processor.py alert_rules.py stream_metrics.py /app/
RUN mkdir -p /checkpoints && chown spark:spark /checkpoints

USER spark
CMD ["/opt/spark/bin/spark-submit", "--master", "local[2]", "--driver-memory", "768m", "/app/sales_stream.py"]