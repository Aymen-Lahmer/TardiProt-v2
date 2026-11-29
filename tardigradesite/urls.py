"""
Routes du site.

Entrées principales :
  /                                  -> la page unique (static/index.html)
  /api/proteins/                     -> liste et recherche des protéines (GET)
  /api/proteins/add/                 -> ajout / mise à jour d'une protéine (POST)
  /api/proteins/<id>/delete/         -> suppression d'une protéine (DELETE / POST)
  /rcsb/                             -> récupération d'un fichier .cif depuis RCSB
  /static/...                        -> CSS, JS, modèles 3D, Three.js
  /<page>/                           -> explore_proteins, protein_details, stress
"""

from django.urls import path, re_path
from django.views.static import serve

from . import views
from .settings import STATIC_DIR

urlpatterns = [
    path('', views.index, name='index'),
    
    # API modulaire des protéines (CRUD + synchronisation JSON)
    path('api/proteins/', views.proteins, name='proteins'),
    path('api/proteins/add/', views.add_protein, name='add_protein'),
    path('api/proteins/<int:protein_id>/delete/', views.delete_protein, name='delete_protein'),
    
    # Fichiers statiques et proxy RCSB
    re_path(r'^static/(?P<path>.+)$', serve, {'document_root': str(STATIC_DIR)}),
    path('rcsb/', views.get_rcsb_cif, name='rcsb_cif'),
    
    # Toujours laisser cette route générique en dernier
    path('<str:name>/', views.page, name='page'),
]