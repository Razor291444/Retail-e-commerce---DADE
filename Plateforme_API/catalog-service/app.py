import os
from dataclasses import asdict
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from graphql import GraphQLError
from pymongo import MongoClient, ReturnDocument
import strawberry
from strawberry.fastapi import GraphQLRouter
from strawberry.types import Info

from common.security import authorize, configure_json_logging, install_security

configure_json_logging()
client = MongoClient(os.getenv("MONGO_URL", "mongodb://localhost:27017"))
products = client[os.getenv("MONGO_DATABASE", "market")][
    os.getenv("MONGO_COLLECTION", "catalog")
]
app = FastAPI(title="ReMarket Catalog GraphQL")
install_security(app)

CATALOG_READ_ROLES = {
    "admin",
    "catalog_manager",
    "analyst",
    "logistics",
    "service_account",
    "customer",
}
CATALOG_WRITE_ROLES = {"admin", "catalog_manager"}


@strawberry.type
class Product:
    product_id: Optional[int] = None
    barcode: str = ""
    name: str = ""
    brand: Optional[str] = None
    category: Optional[str] = None
    image_url: Optional[str] = None
    price: float = 0
    quantity: int = 0
    status: str = "active"


@strawberry.input
class ProductInput:
    barcode: str
    name: str
    brand: Optional[str] = None
    category: Optional[str] = None
    image_url: Optional[str] = None
    price_cents: int = 0
    quantity: int = 0


@strawberry.input
class ProductUpdateInput:
    barcode: Optional[str] = None
    name: Optional[str] = None
    brand: Optional[str] = None
    category: Optional[str] = None
    image_url: Optional[str] = None
    price_cents: Optional[int] = None
    quantity: Optional[int] = None
    status: Optional[str] = None


def to_product(document) -> Product:
    price_cents = document.get("price_cents")
    price = (
        float(price_cents) / 100
        if price_cents is not None
        else float(document.get("price", 0) or 0)
    )
    return Product(
        product_id=document.get("product_id"),
        barcode=document.get("barcode", ""),
        name=document.get("name", document.get("product_name", "")),
        brand=document.get("brand", document.get("brands")),
        category=document.get("category", document.get("categories")),
        image_url=document.get("imageUrl", document.get("image_url")),
        price=price,
        quantity=int(document.get("quantity", 0) or 0),
        status=document.get("status", "active"),
    )


def require_catalog_role(info: Info, roles: set[str]) -> dict:
    request: Request = info.context["request"]
    try:
        return authorize(request, roles)
    except HTTPException as exc:
        if exc.status_code == 403:
            raise GraphQLError(
                "Insufficient role", extensions={"code": "FORBIDDEN"}
            ) from exc
        raise


@strawberry.type
class Query:
    @strawberry.field
    def products(
        self, info: Info, search: Optional[str] = None, limit: int = 20
    ) -> list[Product]:
        claims = require_catalog_role(info, CATALOG_READ_ROLES)
        filters = []
        if search:
            filters.append({"$text": {"$search": search}})
        if not set(claims["roles"]).intersection(CATALOG_WRITE_ROLES):
            filters.append({"status": {"$ne": "inactive"}})
        query = (
            {"$and": filters}
            if len(filters) > 1
            else filters[0]
            if filters
            else {}
        )
        return [
            to_product(product)
            for product in products.find(query).limit(min(max(limit, 1), 100))
        ]

    @strawberry.field
    def product(self, info: Info, product_id: int) -> Optional[Product]:
        claims = require_catalog_role(info, CATALOG_READ_ROLES)
        query = {"product_id": product_id}
        if not set(claims["roles"]).intersection(CATALOG_WRITE_ROLES):
            query["status"] = {"$ne": "inactive"}
        document = products.find_one(query)
        return to_product(document) if document else None


@strawberry.type
class Mutation:
    @strawberry.mutation
    def create_product(self, info: Info, product: ProductInput) -> Product:
        require_catalog_role(info, CATALOG_WRITE_ROLES)
        if (
            not product.barcode.strip()
            or not product.name.strip()
            or product.price_cents < 0
            or product.quantity < 0
        ):
            raise GraphQLError("Invalid product values", extensions={"code": "BAD_USER_INPUT"})
        if products.find_one({"barcode": product.barcode}):
            raise GraphQLError("Barcode already exists", extensions={"code": "CONFLICT"})
        current = products.find_one(sort=[("product_id", -1)])
        product_id = int((current or {}).get("product_id", 0)) + 1
        document = {
            "product_id": product_id,
            "barcode": product.barcode,
            "name": product.name,
            "brand": product.brand,
            "category": product.category,
            "image_url": product.image_url,
            "price_cents": product.price_cents,
            "quantity": product.quantity,
            "status": "active",
        }
        products.insert_one(document)
        return to_product(document)

    @strawberry.mutation
    def update_product(
        self, info: Info, product_id: int, product: ProductUpdateInput
    ) -> Optional[Product]:
        require_catalog_role(info, CATALOG_WRITE_ROLES)
        updates = {
            key: value
            for key, value in asdict(product).items()
            if value is not None
        }
        if "price_cents" in updates and updates["price_cents"] < 0:
            raise GraphQLError("Invalid product price", extensions={"code": "BAD_USER_INPUT"})
        if "quantity" in updates and updates["quantity"] < 0:
            raise GraphQLError("Invalid product quantity", extensions={"code": "BAD_USER_INPUT"})
        if not updates:
            raise GraphQLError("No product fields provided", extensions={"code": "BAD_USER_INPUT"})
        document = products.find_one_and_update(
            {"product_id": product_id},
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )
        return to_product(document) if document else None

    @strawberry.mutation
    def archive_product(self, info: Info, product_id: int) -> Optional[Product]:
        require_catalog_role(info, CATALOG_WRITE_ROLES)
        document = products.find_one_and_update(
            {"product_id": product_id},
            {"$set": {"status": "inactive"}},
            return_document=ReturnDocument.AFTER,
        )
        return to_product(document) if document else None

    @strawberry.mutation
    def delete_product(self, info: Info, product_id: int) -> bool:
        require_catalog_role(info, CATALOG_WRITE_ROLES)
        return products.delete_one({"product_id": product_id}).deleted_count == 1


schema = strawberry.Schema(query=Query, mutation=Mutation)


async def graphql_context(request: Request) -> dict[str, Request]:
    return {"request": request}


app.include_router(
    GraphQLRouter(schema, context_getter=graphql_context), prefix="/graphql"
)


@app.get("/health")
def health():
    client.admin.command("ping")
    return {"status": "ok", "service": "catalog"}
