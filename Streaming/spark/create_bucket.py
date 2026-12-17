"""Crée le bucket du Data Lake s'il n'existe pas encore."""
import os
import time

import boto3
from botocore.exceptions import BotoCoreError, ClientError

client = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT"], region_name="us-east-1",
                      aws_access_key_id=os.environ["S3_ACCESS_KEY"], aws_secret_access_key=os.environ["S3_SECRET_KEY"])
bucket = os.environ["S3_BUCKET"]
for attempt in range(30):
    try:
        if bucket not in [b["Name"] for b in client.list_buckets()["Buckets"]]:
            client.create_bucket(Bucket=bucket)
        print(f"Bucket {bucket} prêt.")
        break
    except (BotoCoreError, ClientError) as error:
        print(f"RustFS pas encore prêt : {error}")
        time.sleep(2)
else:
    raise SystemExit("RustFS est injoignable.")
