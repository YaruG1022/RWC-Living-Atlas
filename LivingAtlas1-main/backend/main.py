"""
-- Living Atlas Backend
-- WSU 421/423 Senior Design Project
-- Joshua Long, Mitchell Kolb (Author of Backend), Sierra Svetlik
-- 1/11/23 - 12/10/23
"""
import os
import json
from local_config import load_local_config

load_local_config()

#importing libraries for the backend
import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware





#importing functions from other files
from database import conn, cur
from account import account_router
from endpoint_files.card import card_router
from endpoint_files.card_comments import card_comments_router
from endpoint_files.workspace import workspace_router
from endpoint_files.project_drafts import router as project_drafts_router
from endpoint_files.card_arcgis_links import card_arcgis_links_router
from endpoint_files.card_description import router as card_description_router
from endpoint_files import filterbar_router
from endpoint_files import map_router
from endpoint_files import arcgis_router
from endpoint_files import images_router
from endpoint_files.cards_summary import cards_summary_router
from endpoint_files.atlas_summary import atlas_summary_router
from endpoint_files.gis_import import router as gis_import_router




#mkGoogleStorageV2
app = FastAPI(title="Living Atlas Backend")





#CORSMiddleware allows requests to be made from a differenet ip, domain name, or port.
origins = [
    "http://localhost:3000",
    "localhost:3000",
    "http://verdant-smakager-ef450d.netlify.app",
    "https://verdant-smakager-ef450d.netlify.app",
    "https://65458b6817130a911cac80a9--verdant-smakager-ef450d.netlify.app",
    "https://65459daee8a10b1fed3df76c--resonant-basbousa-1a5433.netlify.app",
    "https://67f74e0aa010dfc87b1e32f0--willowy-twilight-157839.netlify.app",
    "https://willowy-twilight-157839.netlify.app",
    "*"  # Allow all origins for debugging (remove in production)
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Retry-After"],
    max_age=3600  # Cache preflight requests for 1 hour
)





#Inital Endpoints
@app.get("/")
def index():
    return {"Default": "Data For Living Atlas"}


@app.get("/test_cate")
def test_cate():
    cur.execute("SELECT * FROM categories")
    rows = cur.fetchall()
    return {"data": rows}





# Calling for the importing of endpoints from other files
app.include_router(account_router)
app.include_router(card_router)
app.include_router(card_comments_router)
app.include_router(workspace_router)
app.include_router(project_drafts_router)
app.include_router(card_arcgis_links_router)
app.include_router(card_description_router)
app.include_router(filterbar_router)
app.include_router(map_router)
app.include_router(arcgis_router)
app.include_router(gis_import_router)
app.include_router(images_router)
app.include_router(cards_summary_router)
app.include_router(atlas_summary_router)

# The image router resolves /uploads through card ownership, including legacy local paths.
@app.middleware("http")
async def protect_personal_responses(request, call_next):
    response = await call_next(request)
    # Preserve explicit no-store responses such as email sign-in challenges.
    if response.headers.get("Cache-Control") == "no-store":
        return response
    if request.headers.get("authorization") or request.url.path.startswith((
        "/uploads/", "/downloadFile", "/cardImageProxy/", "/imageUrlProxy", "/cardImages/", "/cardArcGISLinks",
    )):
        response.headers["Cache-Control"] = "private, no-store"
    return response




@app.on_event("shutdown")
def shutdown_event():
    if cur:
        cur.close()
    if conn:
        conn.close()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))  # Render sets this PORT automatically
    uvicorn.run(app, host="0.0.0.0", port=port)

"""
Index
test cate
"""
