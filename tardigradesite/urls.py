"""
Routes du site.

Quatre entrées :
  /                 -> la page unique (static/index.html)
  /api/proteins/    -> l'API JSON des protéines
  /static/...       -> CSS, JS, modèles 3D, Three.js
  /<page>/          -> explore_proteins, protein_details, stress (static/pages/)

Les fichiers statiques sont servis par Django lui-même pour que le dossier
fonctionne avec un simple « manage.py runserver », sans collectstatic.
"""

from django.urls import path, re_path

from . import views
from .settings import STATIC_DIR

urlpatterns = [
    path('', views.index, name='index'),
    path('api/proteins/', views.proteins, name='proteins'),
    path('api/proteins/import/', views.import_protein_data, name='import_protein_data'),
    path('api/proteins/delete/', views.delete_protein, name='delete_protein'),
    path('api/family/', views.family, name='family'),
    path('api/family/delete/', views.delete_family, name='delete_family'),
    re_path(r'^static/(?P<path>.+)$', views.serve_static, {'document_root': str(STATIC_DIR)}),
    path('rcsb/', views.get_rcsb_cif, name='rcsb_cif'),
    path('<str:name>/', views.page, name='page'),
    path('api/simulation/', views.simulation, name='simulation'),
    
]
