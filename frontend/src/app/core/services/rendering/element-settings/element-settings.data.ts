// GENERADO por tools/import-metrica-element-settings.cjs: no editar a mano.
// Definiciones del panel «Configuración de Elemento» por tipo, con los mismos
// controles, rangos, unidades y etiquetas que la referencia.
import type { SettingsControl, SettingsTab, TransitionCatalog } from './element-settings.model';

export const ElementSettingsData: Readonly<Record<string, readonly SettingsTab[]>> = {
 "Group": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Enlazado",
     "backgroundColor": "#009191",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": false,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Grupo",
     "components": [
      {
       "id": "opacity",
       "label": "Opacidad",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "StandardGroup": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Estándar",
     "backgroundColor": "#009191",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": false,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group",
     "showCheckbox": false,
     "disabled": true
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group",
     "showCheckbox": false,
     "disabled": true
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": []
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  }
 ],
 "Slide": [
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "slide",
     "label": "Diapositiva",
     "hideMenu": true,
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "hideMenu": true,
       "values": {
        "color": "#000000",
        "disableAlpha": true
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "TacticalBoard": [
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "field",
     "label": "Fondo",
     "hideMenu": true,
     "components": [
      {
       "id": "backgroundColor",
       "label": "Color de Fondo",
       "type": "Color",
       "values": {
        "color": "#000000",
        "disableAlpha": true
       }
      },
      {
       "id": "fieldColor",
       "label": "Color de Campo",
       "type": "Color",
       "values": {
        "color": "#00ff00"
       }
      },
      {
       "id": "fieldLineColor",
       "label": "Color de Línea",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "fieldPadding",
       "label": "Margen de Campo",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.1,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    },
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Cámara 3D",
     "components": [
      {
       "id": "camera3d.position.x",
       "label": "Posición X",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.position.y",
       "label": "Posición Y",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.5,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.position.z",
       "label": "Posición Z",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.01,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.x",
       "label": "Mira a X",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.y",
       "label": "Mira a Y",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.5,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.z",
       "label": "Mira a Z",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -1,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.fov",
       "label": "Campo de Visión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 10,
        "max": 100,
        "step": 0.1,
        "decimals": 1
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "ShapePlanar": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Forma",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#000000"
       }
      },
      {
       "id": "fade",
       "label": "Fundido",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       },
       "isHidden": {
        "rule": "fade:isHidden"
       }
      },
      {
       "id": "strokeColor",
       "label": "Color de Contorno",
       "type": "Color",
       "values": {
        "color": "#0000ff"
       }
      },
      {
       "id": "strokeWidth",
       "label": "Ancho de Contorno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "size",
       "label": "Tamaño",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0.1,
         "min": 0.001,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        },
        "y": {
         "unit": "NoUnit",
         "value": 0.1,
         "min": 0.001,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        }
       },
       "menu": [
        {
         "separator": true
        },
        {
         "id": "fit-to-full",
         "label": "Ajustar al 100%"
        },
        {
         "id": "fit-to-width",
         "label": "Ajustar al Ancho"
        },
        {
         "id": "fit-to-height",
         "label": "Ajustar al Alto"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuSize"
       }
      },
      {
       "id": "borderRadius",
       "label": "Esquinas Redondeadas",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.5,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "shapeType",
       "label": "Tipo de Forma",
       "type": "Dropdown",
       "values": {
        "selected": "rectangle",
        "options": [
         {
          "id": "rectangle",
          "label": "Rectángulo"
         },
         {
          "id": "triangle",
          "label": "Triángulo"
         },
         {
          "id": "hexagon",
          "label": "Hexágono"
         },
         {
          "id": "circle",
          "label": "Círculo"
         }
        ]
       }
      },
      {
       "id": "image",
       "label": "Imagen",
       "type": "Path",
       "values": {
        "path": "",
        "openDialog": true,
        "filterType": "Image",
        "selectDirectory": false
       }
      },
      {
       "id": "offset",
       "label": "Desplazamiento",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        }
       }
      },
      {
       "id": "repeat",
       "label": "Repetición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 2,
         "step": 0.001,
         "decimals": 3
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 2,
         "step": 0.001,
         "decimals": 3
        }
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Shape3d": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Forma 3D",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {}
      },
      {
       "id": "type",
       "label": "Tipo",
       "type": "Dropdown",
       "values": {
        "selected": "cube",
        "options": [
         {
          "id": "cube",
          "label": "Cube"
         }
        ]
       }
      },
      {
       "id": "size",
       "label": "Tamaño",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "min": 0.01,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "min": 0.01,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "z": {
         "unit": "NoUnit",
         "min": 0.01,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Ring": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Anillo",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {}
      },
      {
       "id": "radius",
       "label": "Radio",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "segments",
       "label": "Cantidad de Unidades",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 10,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "gap",
       "label": "Longitud de Espacio",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 2,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "width",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "height",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 3,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Radar": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Radar",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "radius",
       "label": "Radio",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Circle": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Círculo",
     "components": [
      {
       "id": "fillColor",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "radius",
       "label": "Radio",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0.1,
         "min": 0.01,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        },
        "y": {
         "unit": "NoUnit",
         "value": 0.1,
         "min": 0.01,
         "max": 1,
         "step": 0.001,
         "decimals": 3
        }
       }
      },
      {
       "id": "fillType",
       "label": "Tipo de Relleno",
       "type": "Dropdown",
       "values": {
        "selected": "solid",
        "options": [
         {
          "id": "solid",
          "label": "Sólido"
         },
         {
          "id": "stripes",
          "label": "Rayas"
         }
        ]
       }
      },
      {
       "id": "fillSize",
       "label": "Tamaño de Relleno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "fillSize:isDisabled"
       }
      },
      {
       "id": "fillRotation",
       "label": "Orientación de Relleno",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       },
       "isDisabled": {
        "rule": "fillRotation:isDisabled"
       }
      },
      {
       "id": "borderWidth",
       "label": "Ancho de Borde",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "borderColor",
       "label": "Color de Borde",
       "type": "Color",
       "values": {
        "color": "#000000"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Halo": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Foco",
     "components": [
      {
       "id": "haloColor",
       "label": "Color de Halo",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "ringColor",
       "label": "Color de Anillo",
       "type": "Color",
       "values": {
        "color": "#000000"
       }
      },
      {
       "id": "heightOpacity",
       "label": "Opacidad de Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.01,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "height",
       "label": "Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "fade",
       "label": "Fundido",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 3,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "radius",
       "label": "Radio",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Polygon": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Polígono",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "edgeOpacity",
       "label": "Fundido de Bordes",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 0,
        "max": 50,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "arrowMultiplier",
       "label": "Ancho de Punta",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "arrowMultiplier:isDisabled"
       }
      },
      {
       "id": "thicknessMultiplier",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "thicknessMultiplier:isDisabled"
       }
      },
      {
       "id": "widthMultiplier",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "dashSize",
       "label": "Tamaño de Guión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "dashSize:isDisabled"
       }
      },
      {
       "id": "arrowType",
       "label": "Tipo de Línea",
       "type": "Dropdown",
       "values": {
        "selected": "static",
        "options": [
         {
          "id": "static",
          "label": "Continua"
         },
         {
          "id": "dashed",
          "label": "Discontinua"
         },
         {
          "id": "dynamic",
          "label": "Con Flechas"
         }
        ]
       }
      },
      {
       "id": "height",
       "label": "Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "heightCenter",
       "label": "Centro de Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -1,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "heightCenter:isDisabled"
       }
      },
      {
       "id": "curvature",
       "label": "Curvatura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -2,
        "max": 2,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "curvature:isDisabled"
       }
      },
      {
       "id": "fillColor",
       "label": "Color de Relleno",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "fillType",
       "label": "Tipo de Relleno",
       "type": "Dropdown",
       "values": {
        "selected": "solid",
        "options": [
         {
          "id": "solid",
          "label": "Sólido"
         },
         {
          "id": "stripes",
          "label": "Rayas"
         },
         {
          "id": "squared",
          "label": "Cuadros"
         }
        ]
       }
      },
      {
       "id": "fillSize",
       "label": "Tamaño de Relleno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "fillSize:isDisabled"
       }
      },
      {
       "id": "fillRotation",
       "label": "Orientación de Relleno",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       },
       "isDisabled": {
        "rule": "fillRotation:isDisabled"
       }
      },
      {
       "id": "closed",
       "label": "Cerrado",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Line": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Línea",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "edgeOpacity",
       "label": "Fundido de Bordes",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 0,
        "max": 50,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "arrowMultiplier",
       "label": "Ancho de Punta",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "arrowMultiplier:isDisabled"
       }
      },
      {
       "id": "thicknessMultiplier",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "thicknessMultiplier:isDisabled"
       }
      },
      {
       "id": "widthMultiplier",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "dashSize",
       "label": "Tamaño de Guión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "dashSize:isDisabled"
       }
      },
      {
       "id": "arrowType",
       "label": "Tipo de Línea",
       "type": "Dropdown",
       "values": {
        "selected": "static",
        "options": [
         {
          "id": "static",
          "label": "Continua"
         },
         {
          "id": "dashed",
          "label": "Discontinua"
         },
         {
          "id": "dynamic",
          "label": "Con Flechas"
         }
        ]
       }
      },
      {
       "id": "height",
       "label": "Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "heightCenter",
       "label": "Centro de Altura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -1,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "heightCenter:isDisabled"
       }
      },
      {
       "id": "curvature",
       "label": "Curvatura",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -2,
        "max": 2,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "curvature:isDisabled"
       }
      },
      {
       "id": "fillColor",
       "label": "Color de Relleno",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "fillType",
       "label": "Tipo de Relleno",
       "type": "Dropdown",
       "values": {
        "selected": "solid",
        "options": [
         {
          "id": "solid",
          "label": "Sólido"
         },
         {
          "id": "stripes",
          "label": "Rayas"
         },
         {
          "id": "squared",
          "label": "Cuadros"
         }
        ]
       }
      },
      {
       "id": "fillSize",
       "label": "Tamaño de Relleno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "fillSize:isDisabled"
       }
      },
      {
       "id": "fillRotation",
       "label": "Orientación de Relleno",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       },
       "isDisabled": {
        "rule": "fillRotation:isDisabled"
       }
      },
      {
       "id": "closed",
       "label": "Cerrado",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Freehand": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Mano Alzada",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "tOpacity",
       "label": "Fundido",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "edgeOpacity",
       "label": "Fundido de Bordes",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 0,
        "max": 100,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "arrowMultiplier",
       "label": "Ancho de Punta",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "thicknessMultiplier",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "thicknessMultiplier:isDisabled"
       }
      },
      {
       "id": "widthMultiplier",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "isDashed",
       "label": "Discontinua",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      },
      {
       "id": "dashSize",
       "label": "Tamaño de Guión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "dashSize:isDashed"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Trace": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Rastro",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "edgeOpacity",
       "label": "Fundido de Bordes",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 0,
        "max": 100,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "arrowMultiplier",
       "label": "Ancho de Punta",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "arrowMultiplier:showFuture"
       }
      },
      {
       "id": "thicknessMultiplier",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "thicknessMultiplier:isDisabled"
       }
      },
      {
       "id": "widthMultiplier",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "isDashed",
       "label": "Discontinua",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      },
      {
       "id": "dashSize",
       "label": "Tamaño de Guión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "dashSize:isDashed"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "FutureTrail": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Trayecto Futuro",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "edgeOpacity",
       "label": "Fundido de Bordes",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 0,
        "max": 100,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "arrowMultiplier",
       "label": "Ancho de Punta",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "arrowMultiplier:showFuture"
       }
      },
      {
       "id": "thicknessMultiplier",
       "label": "Grosor",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "thicknessMultiplier:isDisabled"
       }
      },
      {
       "id": "widthMultiplier",
       "label": "Ancho",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 4,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "isDashed",
       "label": "Discontinua",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      },
      {
       "id": "dashSize",
       "label": "Tamaño de Guión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 5,
        "step": 0.001,
        "decimals": 3
       },
       "isDisabled": {
        "rule": "dashSize:isDashed"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Magnifier": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Lupa",
     "components": [
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "radius",
       "label": "Radio",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "zoom",
       "label": "Zoom",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "strokeWidth",
       "label": "Ancho de Contorno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.005,
        "max": 0.1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "shadowWidth",
       "label": "Ancho de Sombra",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.05,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Text": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Texto",
     "components": [
      {
       "id": "text",
       "label": "Texto",
       "type": "TextBox",
       "values": {
        "text": "Insert Text"
       },
       "fillMenu": {
        "rule": "fillMenuText"
       },
       "menu": [
        {
         "separator": true
        },
        {
         "id": "name",
         "label": "Añadir Nombre"
        },
        {
         "id": "speed",
         "label": "Añadir Velocidad"
        },
        {
         "id": "distance",
         "label": "Añadir Distancia"
        },
        {
         "id": "distance-covered",
         "label": "Añadir Distancia Recorrida"
        },
        {
         "id": "timer",
         "label": "Añadir Cronómetro"
        },
        {
         "id": "countdown",
         "label": "Añadir Cuenta Atrás"
        },
        {
         "separator": true
        },
        {
         "id": "track-name",
         "label": "Añadir Nombre desde"
        },
        {
         "id": "track-speed",
         "label": "Añadir Velocidad desde"
        },
        {
         "id": "track-distance",
         "label": "Añadir Distancia entre"
        },
        {
         "id": "track-distance-covered",
         "label": "Añadir Distancia Recorrida desde"
        },
        {
         "separator": true
        },
        {
         "id": "home-width",
         "label": "Añadir Ancho de Local"
        },
        {
         "id": "home-length",
         "label": "Añadir Longitud de Local"
        },
        {
         "id": "away-width",
         "label": "Añadir Ancho de Visitante"
        },
        {
         "id": "away-length",
         "label": "Añadir Longitud de Visitante"
        },
        {
         "separator": true
        },
        {
         "id": "title",
         "label": "Añadir Título"
        },
        {
         "id": "notes",
         "label": "Añadir Notas"
        },
        {
         "id": "tags",
         "label": "Añadir Etiquetas"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuText"
       }
      },
      {
       "id": "color",
       "label": "Color",
       "type": "Color",
       "values": {}
      },
      {
       "id": "fontSize",
       "label": "Tamaño de Fuente",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "fontFamily",
       "label": "Familia de Fuente",
       "type": "Dropdown",
       "values": {
        "selected": "default",
        "options": [
         {
          "id": "default",
          "label": "Default"
         }
        ]
       },
       "fillValues": {
        "rule": "onFillValuesFontFamily"
       }
      },
      {
       "id": "fontTypeface",
       "label": "Tipo de Fuente",
       "type": "Dropdown",
       "values": {
        "selected": "regular",
        "options": [
         {
          "id": "regular",
          "label": "Default"
         }
        ]
       },
       "fillValues": {
        "rule": "onFillValuesFontTypeface"
       }
      },
      {
       "id": "letterSpacing",
       "label": "Espaciado de Letras",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.1,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "lineHeight",
       "label": "Espaciado de Líneas",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.75,
        "max": 2,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "textAlign",
       "label": "Alineación de Texto",
       "type": "Dropdown",
       "values": {
        "selected": "left",
        "options": [
         {
          "id": "left",
          "label": "Izquierda"
         },
         {
          "id": "center",
          "label": "Centro"
         },
         {
          "id": "right",
          "label": "Derecha"
         }
        ]
       }
      },
      {
       "id": "outlineColor",
       "label": "Color de Contorno",
       "type": "Color",
       "values": {
        "color": "#ff0000"
       }
      },
      {
       "id": "outlineBlur",
       "label": "Desenfoque de Contorno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.05,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "outlineWidth",
       "label": "Ancho de Contorno",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.05,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "outlineOffsetX",
       "label": "Desplazamiento de Contorno X",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.05,
        "max": 0.05,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "outlineOffsetY",
       "label": "Desplazamiento de Contorno Y",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.05,
        "max": 0.05,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "fitParentBounds",
       "label": "Adaptar Límites del Padre",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      },
      {
       "id": "orientateToCamera",
       "label": "Orientar a Cámara",
       "type": "Checkbox",
       "values": {
        "checked": false
       },
       "isDisabled": {
        "rule": "isDisabled"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "text-variables",
     "label": "Variables",
     "hideMenu": true,
     "components": [
      {
       "id": "text-variables-component",
       "alias": {
        "rule": "text-variables-component:alias"
       },
       "label": "Variables",
       "type": "Custom",
       "component": "TextVariablesComponent",
       "values": {}
      }
     ],
     "isHidden": {
      "rule": "isHiddenTextVariables"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Dragger": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Arrastre",
     "components": [
      {
       "id": "sizeFactor",
       "label": "Factor de Tamaño",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.01,
        "max": 2,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "scaleFactor",
       "label": "Factor de Escala",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.5,
        "max": 2,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "threshold",
       "label": "Umbral",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "smoothing",
       "label": "Suavizado",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "fade",
       "label": "Fundido",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.01,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "sourceOpacity",
       "label": "Opacidad de Origen",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "TeamSize": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Tamaño de Equipo",
     "components": [
      {
       "id": "team",
       "label": "Orden de Equipo",
       "type": "Dropdown",
       "values": {
        "selected": "home",
        "options": [
         {
          "id": "home",
          "label": "Local - Visitante"
         },
         {
          "id": "away",
          "label": "Visitante - Local"
         }
        ]
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Offside": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Fuera de Juego",
     "components": [
      {
       "id": "team",
       "label": "Orden de Equipo",
       "type": "Dropdown",
       "values": {
        "selected": "home",
        "options": [
         {
          "id": "home",
          "label": "Local - Visitante"
         },
         {
          "id": "away",
          "label": "Visitante - Local"
         }
        ]
       }
      },
      {
       "id": "automaticColor",
       "label": "Color Automático",
       "type": "Checkbox",
       "values": {
        "checked": false
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "FieldRadar": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Radar de Campo",
     "components": [
      {
       "id": "lineColor",
       "label": "Color de Línea",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       }
      },
      {
       "id": "backgroundColor",
       "label": "Color de Fondo",
       "type": "Color",
       "values": {
        "color": "#00ff00"
       }
      },
      {
       "id": "backgroundPadding",
       "label": "Margen de Fondo",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "visibility3dAnnotations",
       "label": "Visibilidad de Anotaciones 3D",
       "type": "Dropdown",
       "values": {
        "selected": "video-and-radar",
        "options": [
         {
          "id": "video-and-radar",
          "label": "Vídeo + Radar"
         },
         {
          "id": "radar-only",
          "label": "Sólo Radar"
         },
         {
          "id": "video-only",
          "label": "Sólo Vídeo"
         }
        ]
       }
      }
     ],
     "type": "Group"
    },
    {
     "id": "showPlayers",
     "label": "Tracks de Jugadores",
     "showCheckbox": true,
     "checked": true,
     "components": [
      {
       "id": "teamAColor",
       "label": "Color de Equipo A",
       "type": "Color",
       "values": {
        "color": "#ff0000"
       }
      },
      {
       "id": "teamBColor",
       "label": "Color de Equipo B",
       "type": "Color",
       "values": {
        "color": "#0000ff"
       }
      },
      {
       "id": "teamCColor",
       "label": "Color de Equipo C",
       "type": "Color",
       "values": {
        "color": "#00ff00"
       }
      },
      {
       "id": "playerRadius",
       "label": "Radio de Jugador",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 0.1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "playerHeight",
       "label": "Altura de Jugador",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.015,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "showNumbers",
       "label": "Mostrar Números",
       "type": "Checkbox",
       "values": {
        "checked": true
       }
      }
     ],
     "type": "Group"
    },
    {
     "id": "showBall",
     "label": "Mostrar Balón",
     "showCheckbox": true,
     "checked": true,
     "components": [
      {
       "id": "ballRadius",
       "label": "Radio de Balón",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 0.1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "ballHeight",
       "label": "Altura de Balón",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.001,
        "max": 0.015,
        "step": 0.001,
        "decimals": 3
       }
      }
     ],
     "isDisabled": {
      "rule": "isShowBallDisabled"
     },
     "type": "Group"
    }
   ]
  },
  {
   "type": "Tracking",
   "label": "Tracking",
   "groups": [
    {
     "id": "is3d",
     "label": "Tracking de Campo (Perspectiva 3D)",
     "showCheckbox": true,
     "checked": false,
     "button": "FieldTrackingButtonComponent",
     "hint": "FieldTrackingHintComponent",
     "fillMenu": {
      "rule": "fillMenuIs3d"
     },
     "components": [],
     "isDisabled": {
      "rule": "isDisabledIs3d"
     },
     "isHidden": {
      "rule": "isHiddenIs3d"
     },
     "type": "Group"
    },
    {
     "id": "isTracking",
     "label": "Tracking de Jugadores",
     "showCheckbox": true,
     "checked": false,
     "button": "PlayerTrackingButtonComponent",
     "hint": "PlayerTrackingHintComponent",
     "menu": [
      {
       "separator": true
      },
      {
       "id": "remove-tracks",
       "label": "Eliminar Jugadores"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuIsTracking"
     },
     "onClickMenu": {
      "rule": "onClickMenuIsTracking"
     },
     "components": [
      {
       "id": "trackIds",
       "label": "Añadir Jugador...",
       "type": "List",
       "values": {
        "component": {
         "id": "trackIds.values",
         "label": "Anclar a",
         "type": "Dropdown",
         "values": {}
        },
        "values": [],
        "serviceType": "AnnotationTrack"
       },
       "menu": [
        {
         "id": "remove-track",
         "label": "Eliminar Jugador"
        },
        {
         "separator": true
        },
        {
         "id": "rename-track",
         "label": "Renombrar Jugador"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTrack"
       },
       "isHidden": {
        "rule": "isHiddenTrack"
       }
      }
     ],
     "isHidden": {
      "rule": "isHiddenIsTracking"
     },
     "isDisabled": {
      "rule": "isDisabledIsTracking"
     },
     "type": "Group"
    },
    {
     "id": "useCamera3d",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "label": "Cámara 3D",
     "components": [
      {
       "id": "camera3d.position.x",
       "label": "Posición X",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.position.y",
       "label": "Posición Y",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.5,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.position.z",
       "label": "Posición Z",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0.01,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.x",
       "label": "Mira a X",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.y",
       "label": "Mira a Y",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -0.5,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.lookAt.z",
       "label": "Mira a Z",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": -1,
        "max": 1,
        "step": 0.001,
        "decimals": 3
       }
      },
      {
       "id": "camera3d.fov",
       "label": "Campo de Visión",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 10,
        "max": 100,
        "step": 0.1,
        "decimals": 1
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ],
 "Surface": [
  {
   "type": "Edit",
   "label": "Editar",
   "groups": [
    {
     "id": "group-type",
     "label": "Grupo Parental",
     "backgroundColor": "#773B94",
     "hint": "StandardGroupHintComponent",
     "components": [],
     "isHidden": {
      "rule": "isGroupHeaderHidden"
     },
     "hideMenu": true,
     "fillMenu": {
      "rule": "fillMenuGroup"
     },
     "onClickMenu": {
      "rule": "onClickMenuGroup"
     },
     "menu": [
      {
       "id": "group-as-linked",
       "label": "Cambiar a Grupo Enlazado (Enlaza Componentes)"
      },
      {
       "id": "group-as-standard",
       "label": "Cambiar a Grupo Estándar (Desenlaza Componentes)"
      }
     ],
     "type": "Group"
    },
    {
     "id": "transform",
     "label": "Transformación",
     "components": [
      {
       "id": "position",
       "label": "Posición",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "rotation.z",
       "alias": {
        "rule": "rotation.z:alias"
       },
       "label": "Rotación",
       "type": "Slider",
       "values": {
        "unit": "Degree",
        "value": 0,
        "min": -180,
        "max": 180,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scaleAll",
       "label": "Escala (Todo)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "value": 1,
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.x",
       "label": "Escala X",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "scale.y",
       "label": "Escala Y",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      },
      {
       "id": "position.z",
       "label": "Posición 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "value": 0,
        "min": -0.5,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "rotation",
       "alias": {
        "rule": "rotation:alias"
       },
       "label": "Rotación 3D",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        },
        "y": {
         "unit": "Degree",
         "value": 0,
         "min": -180,
         "max": 180,
         "step": 1,
         "decimals": 0
        }
       }
      },
      {
       "id": "scale.z",
       "label": "Escala 3D (Z)",
       "type": "Slider",
       "values": {
        "unit": "Percentage",
        "min": 1,
        "max": 500,
        "step": 1,
        "decimals": 0
       }
      }
     ],
     "menu": [
      {
       "separator": true
      },
      {
       "id": "toggle-lock",
       "label": "Bloquear en Canvas"
      }
     ],
     "fillMenu": {
      "rule": "fillMenuTransform"
     },
     "onClickMenu": {
      "rule": "onClickMenuTransform"
     },
     "type": "Group"
    },
    {
     "id": "anchor-points",
     "label": "Puntos de Anclaje",
     "components": [
      {
       "id": "anchorPointVisualization",
       "label": "Visualización",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 2,
         "step": 0.01,
         "decimals": 2
        }
       }
      },
      {
       "id": "anchorPointTracking",
       "label": "Jugador",
       "type": "Positional",
       "values": {
        "x": {
         "unit": "NoUnit",
         "value": 0,
         "min": -1,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        },
        "y": {
         "unit": "NoUnit",
         "value": 0,
         "min": -2,
         "max": 1,
         "step": 0.01,
         "decimals": 2
        }
       },
       "isDisabled": {
        "rule": "anchorPointTracking:isDisabled"
       }
      }
     ],
     "type": "Group"
    }
   ]
  },
  {
   "type": "Components",
   "label": "Componentes",
   "groups": [
    {
     "id": "isVisible",
     "showCheckbox": true,
     "checked": true,
     "checkboxBorderColor": "#171717",
     "fillValues": {
      "rule": "fillValuesComponentGroupBox"
     },
     "type": "Group",
     "label": "Superficie",
     "components": [
      {
       "id": "surfaceIndex",
       "label": "Superficie",
       "type": "Dropdown",
       "fillValues": {
        "rule": "fillSurfaceIndexValues"
       },
       "isHidden": {
        "rule": "isSurfaceSelectorHidden"
       },
       "values": {
        "selected": "0",
        "options": []
       }
      },
      {
       "id": "startColor",
       "label": "Color Inicial",
       "type": "Color",
       "values": {
        "color": "#ff0000"
       }
      },
      {
       "id": "endColor",
       "label": "Color Final",
       "type": "Color",
       "values": {
        "color": "#0000ff"
       }
      },
      {
       "id": "threeColors",
       "label": "Tres Colores",
       "type": "Checkbox",
       "values": {
        "checked": true
       }
      },
      {
       "id": "middleColor",
       "label": "Color Medio",
       "type": "Color",
       "values": {
        "color": "#ffffff"
       },
       "isDisabled": {
        "rule": "middleColor:isDisabled"
       }
      },
      {
       "id": "startOpacity",
       "label": "Opacidad Inicial",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "middleOpacity",
       "label": "Opacidad Media",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       },
       "isDisabled": {
        "rule": "middleOpacity:isDisabled"
       }
      },
      {
       "id": "endOpacity",
       "label": "Opacidad Final",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "surfaceOpacity",
       "label": "Opacidad",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "center",
       "label": "Centro",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "gradient",
       "label": "Gradiente",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "neutralZoneWidth",
       "label": "Ancho de Zona Neutral",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 0.5,
        "step": 0.01,
        "decimals": 2
       },
       "isDisabled": {
        "rule": "neutralZoneWidth:isDisabled"
       }
      },
      {
       "id": "limitLow",
       "label": "Límite Inferior",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      },
      {
       "id": "limitHigh",
       "label": "Límite Superior",
       "type": "Slider",
       "values": {
        "unit": "NoUnit",
        "min": 0,
        "max": 1,
        "step": 0.01,
        "decimals": 2
       }
      }
     ]
    }
   ]
  },
  {
   "type": "Effects",
   "label": "Efectos",
   "groups": [
    {
     "id": "isChromaKey",
     "label": "Croma",
     "showCheckbox": true,
     "checked": false,
     "components": [],
     "button": "ChromaKeyButtonComponent",
     "hint": "ChromaKeyHintComponent",
     "fillMenu": {
      "rule": "fillMenuIsChromaKey"
     },
     "isDisabled": {
      "rule": "isDisabledIsChromaKey"
     },
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionIn",
     "label": "Transiciones de Entrada",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsIn",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsIn.values",
         "label": "Transiciones de Entrada",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "in"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionOut",
     "label": "Transiciones de Salida",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsOut",
       "label": "Añadir Transición...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsOut.values",
         "label": "Transiciones de Salida",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "out"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    },
    {
     "textColor": "#0C1221",
     "backgroundColor": "#EEEEEE",
     "checkboxBorderColor": "#171717",
     "id": "hasTransitionLoop",
     "label": "Animaciones",
     "showCheckbox": true,
     "components": [
      {
       "id": "transitionsLoop",
       "label": "Añadir Animación...",
       "type": "List",
       "values": {
        "component": {
         "id": "transitionsLoop.values",
         "label": "Animaciones",
         "type": "Custom",
         "component": "EffectTransitionComponent",
         "values": {
          "type": "loop"
         }
        },
        "values": [],
        "serviceType": "AnnotationTransition"
       },
       "menu": [
        {
         "id": "remove-transition",
         "label": "Eliminar"
        }
       ],
       "onClickMenu": {
        "rule": "onClickMenuTransition"
       }
      }
     ],
     "type": "Group"
    }
   ]
  }
 ]
};

/** Transiciones que se pueden agregar: las comunes y las propias de algunos tipos. */
export const TransitionCatalogData: TransitionCatalog = {
 "In": {
  "common": [
   {
    "id": "sprite",
    "duration": 500,
    "targetParams": [
     {
      "id": "sprite",
      "from": 0,
      "to": 1,
      "container": "sprite",
      "key": "",
      "data": {
       "options": {
        "sprite": {
         "path": "app:visualizations/sparkle.apng",
         "filterType": "Image"
        },
        "color": {
         "color": "#ffffff"
        },
        "duration": {
         "value": 1000
        },
        "orientation": {
         "selected": "billboard"
        },
        "sizeAll": {
         "value": 0.3
        }
       }
      }
     }
    ],
    "type": "in"
   },
   {
    "id": "fade",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "fade",
      "from": 0,
      "to": 1,
      "container": "opacity",
      "key": ""
     }
    ]
   },
   {
    "id": "position",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "position",
      "from": 1,
      "to": 0,
      "container": "position",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "rotation",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "rotation",
      "from": 1,
      "to": 0,
      "container": "rotation",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "scale",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "scale",
      "from": 0,
      "to": 1,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 1
       }
      }
     }
    ]
   }
  ],
  "Line": [
   {
    "id": "line-curve",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "lineCurve",
      "from": 0,
      "to": 1,
      "container": "curveIn",
      "key": ""
     }
    ]
   }
  ],
  "Curve": [
   {
    "id": "curve-points",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "curve",
      "from": 0,
      "to": 1,
      "container": "curveIn",
      "key": ""
     }
    ]
   }
  ],
  "Halo": [
   {
    "id": "halo-fade",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "haloFade",
      "from": 1,
      "to": 0,
      "container": "haloFade",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "Ring": [
   {
    "id": "ring-width",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "ringWidth",
      "from": 1,
      "to": 0,
      "container": "width",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "ShapePlanar": [
   {
    "id": "shape-stroke",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "shapeStroke",
      "from": 1,
      "to": 0,
      "container": "stroke",
      "key": "",
      "data": {
       "value": 15
      }
     }
    ]
   }
  ],
  "Dragger": [
   {
    "id": "dragger-move",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "draggerMove",
      "from": 0,
      "to": 1,
      "container": "moveIn",
      "key": ""
     }
    ]
   }
  ],
  "FieldRadar": [
   {
    "id": "camera-position",
    "type": "in",
    "duration": 500,
    "targetParams": [
     {
      "id": "cameraPosition",
      "from": 0,
      "to": 1,
      "container": "cameraPosition",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   }
  ]
 },
 "Out": {
  "common": [
   {
    "id": "sprite",
    "duration": 500,
    "targetParams": [
     {
      "id": "sprite",
      "from": 0,
      "to": 1,
      "container": "sprite",
      "key": "",
      "data": {
       "options": {
        "sprite": {
         "path": "app:visualizations/sparkle.apng",
         "filterType": "Image"
        },
        "color": {
         "color": "#ffffff"
        },
        "duration": {
         "value": 1000
        },
        "orientation": {
         "selected": "billboard"
        },
        "sizeAll": {
         "value": 0.3
        }
       }
      }
     }
    ],
    "type": "out"
   },
   {
    "id": "fade",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "fade",
      "from": 1,
      "to": 0,
      "container": "opacity",
      "key": ""
     }
    ]
   },
   {
    "id": "position",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "position",
      "from": 0,
      "to": 1,
      "container": "position",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "rotation",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "rotation",
      "from": 0,
      "to": 1,
      "container": "rotation",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "scale",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "scale",
      "from": 1,
      "to": 0,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 1
       }
      }
     }
    ]
   }
  ],
  "Line": [
   {
    "id": "line-curve",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "lineCurve",
      "from": 0,
      "to": 1,
      "container": "curveOut",
      "key": ""
     }
    ]
   }
  ],
  "Curve": [
   {
    "id": "curve-points",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "curve",
      "from": 0,
      "to": 1,
      "container": "curveOut",
      "key": ""
     }
    ]
   }
  ],
  "Halo": [
   {
    "id": "halo-fade",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "haloFade",
      "from": 0,
      "to": 1,
      "container": "haloFade",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "Ring": [
   {
    "id": "ring-width",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "ringWidth",
      "from": 0,
      "to": 1,
      "container": "width",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "ShapePlanar": [
   {
    "id": "shape-stroke",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "shapeStroke",
      "from": 0,
      "to": 1,
      "container": "stroke",
      "key": "",
      "data": {
       "value": 15
      }
     }
    ]
   }
  ],
  "Dragger": [
   {
    "id": "dragger-move",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "draggerMove",
      "from": 0,
      "to": 1,
      "container": "moveOut",
      "key": ""
     }
    ]
   }
  ],
  "FieldRadar": [
   {
    "id": "camera-position",
    "type": "out",
    "duration": 500,
    "targetParams": [
     {
      "id": "cameraPosition",
      "from": 0,
      "to": 1,
      "container": "cameraPosition",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   }
  ]
 },
 "Loop": {
  "common": [
   {
    "id": "position-x",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "position",
      "from": 1,
      "to": 0,
      "container": "position",
      "key": "",
      "data": {
       "x": {
        "value": 1
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "position-y",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "position",
      "from": 1,
      "to": 0,
      "container": "position",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 1
       },
       "z": {
        "value": 0
       }
      }
     }
    ]
   },
   {
    "id": "position-z",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "position",
      "from": 1,
      "to": 0,
      "container": "position",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 1
       }
      }
     }
    ]
   },
   {
    "id": "rotation-x",
    "type": "loop",
    "duration": 3000,
    "loop": true,
    "direction": "normal",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "rotation",
      "from": 0,
      "to": 6.283185307179586,
      "container": "rotation",
      "key": "",
      "data": {
       "x": {
        "value": 1
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "rotation-y",
    "type": "loop",
    "duration": 3000,
    "loop": true,
    "direction": "normal",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "rotation",
      "from": 0,
      "to": 6.283185307179586,
      "container": "rotation",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 1
       },
       "z": {
        "value": 0
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "rotation-z",
    "type": "loop",
    "duration": 3000,
    "loop": true,
    "direction": "normal",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "rotation",
      "from": 0,
      "to": 6.283185307179586,
      "container": "rotation",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 1
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "scale-xy",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "scale",
      "from": 0,
      "to": 1,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 1
       },
       "y": {
        "value": 1
       },
       "z": {
        "value": 0
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "scale-x",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "scale",
      "from": 0,
      "to": 1,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 1
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 0
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "scale-y",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "scale",
      "from": 0,
      "to": 1,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 1
       },
       "z": {
        "value": 0
       },
       "loop": true
      }
     }
    ]
   },
   {
    "id": "scale-z",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "scale",
      "from": 0,
      "to": 1,
      "container": "scale",
      "key": "",
      "data": {
       "x": {
        "value": 0
       },
       "y": {
        "value": 0
       },
       "z": {
        "value": 1
       },
       "loop": true
      }
     }
    ]
   }
  ],
  "Ring": [
   {
    "id": "ring-width",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "ringWidth",
      "from": 1,
      "to": 0,
      "container": "width",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "Halo": [
   {
    "id": "halo-fade",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "haloFade",
      "from": 1,
      "to": 0,
      "container": "haloFade",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ],
  "ShapePlanar": [
   {
    "id": "shape-stroke",
    "type": "loop",
    "duration": 500,
    "loop": true,
    "direction": "alternate",
    "offsetFactor": 0,
    "amplitudeFactor": 1,
    "targetParams": [
     {
      "id": "shapeStroke",
      "from": 1,
      "to": 0,
      "container": "stroke",
      "key": "",
      "data": {
       "value": 1
      }
     }
    ]
   }
  ]
 }
};

/** Nombre de cada transición. */
export const TransitionLabels: Readonly<Record<string, string>> = {
 "fade": "Fundido",
 "position": "Posición",
 "rotation": "Rotación",
 "scale": "Escala",
 "sprite": "Animación",
 "line-curve": "Puntos de Línea",
 "curve-points": "Puntos de Mano Alzada",
 "halo-fade": "Fundido de Halo",
 "ring-width": "Ancho de Anillo",
 "shape-stroke": "Contorno de Forma",
 "dragger-move": "Movimiento de Arrastre",
 "camera-position": "Posición de Cámara",
 "position-x": "Posición X",
 "position-y": "Posición Y",
 "position-z": "Posición Z",
 "rotation-x": "Rotación X",
 "rotation-y": "Rotación Y",
 "rotation-z": "Rotación Z",
 "scale-xy": "Escala (Todo)",
 "scale-x": "Escala X",
 "scale-y": "Escala Y",
 "scale-z": "Escala Z"
};

/** Controles del editor de cada transición (InOut y Loop son la base; el resto se agrega según el tipo). */
export const TransitionEditorData: Readonly<Record<string, readonly SettingsControl[]>> = {
 "CameraPosition": [
  {
   "id": "targetParams[0].data.x.value",
   "label": "Posición X",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -1,
    "max": 1,
    "step": 0.01,
    "decimals": 2
   }
  },
  {
   "id": "targetParams[0].data.y.value",
   "label": "Posición Y",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -1,
    "max": 1,
    "step": 0.01,
    "decimals": 2
   }
  },
  {
   "id": "targetParams[0].data.z.value",
   "label": "Posición Z",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -1,
    "max": 1,
    "step": 0.01,
    "decimals": 2
   }
  }
 ],
 "InOut": [
  {
   "id": "duration",
   "label": "Duración",
   "type": "Slider",
   "values": {
    "unit": "Seconds",
    "value": 500,
    "min": 0,
    "max": 2,
    "step": 0.1,
    "decimals": 1
   }
  }
 ],
 "Shape": [
  {
   "id": "targetParams[0].data.value",
   "label": "Ancho",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -1,
    "max": 1,
    "step": 0.01,
    "decimals": 2
   }
  }
 ],
 "Halo": [
  {
   "id": "targetParams[0].data.value",
   "label": "Fundido",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -3,
    "max": 3,
    "step": 0.01,
    "decimals": 2
   }
  }
 ],
 "Ring": [
  {
   "id": "targetParams[0].data.value",
   "label": "Ancho",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -5,
    "max": 5,
    "step": 0.01,
    "decimals": 2
   }
  }
 ],
 "Loop": [
  {
   "id": "duration",
   "label": "Periodo",
   "type": "Slider",
   "values": {
    "unit": "Seconds",
    "value": 500,
    "min": 0,
    "max": 5,
    "step": 0.1,
    "decimals": 1
   }
  },
  {
   "id": "amplitudeFactor",
   "label": "Amplitud",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "value": 0,
    "min": 0,
    "max": 100,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "offsetFactor",
   "label": "Desplazamiento",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "value": 0,
    "min": -100,
    "max": 100,
    "step": 1,
    "decimals": 0
   }
  }
 ],
 "Position": [
  {
   "id": "targetParams[0].data",
   "label": "Posición",
   "type": "Positional",
   "values": {
    "x": {
     "unit": "NoUnit",
     "value": 0,
     "min": -1,
     "max": 2,
     "step": 0.01,
     "decimals": 2
    },
    "y": {
     "unit": "NoUnit",
     "value": 0,
     "min": -1,
     "max": 2,
     "step": 0.01,
     "decimals": 2
    }
   }
  },
  {
   "id": "targetParams[0].data.z.value",
   "label": "Posición 3D (Z)",
   "type": "Slider",
   "values": {
    "unit": "NoUnit",
    "value": 0,
    "min": -0.5,
    "max": 0.5,
    "step": 0.01,
    "decimals": 2
   }
  }
 ],
 "Rotation": [
  {
   "id": "targetParams[0].data.z.value",
   "label": "Rotación",
   "type": "Slider",
   "values": {
    "unit": "Degree",
    "value": 0,
    "min": -180,
    "max": 180,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "targetParams[0].data",
   "label": "Rotación 3D",
   "type": "Positional",
   "values": {
    "x": {
     "unit": "Degree",
     "value": 0,
     "min": -180,
     "max": 180,
     "step": 1,
     "decimals": 0
    },
    "y": {
     "unit": "Degree",
     "value": 0,
     "min": -180,
     "max": 180,
     "step": 1,
     "decimals": 0
    }
   }
  }
 ],
 "Scale": [
  {
   "id": "targetParams[0].data.all.value",
   "label": "Escala (Todo)",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "value": 1,
    "min": 1,
    "max": 500,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "targetParams[0].data.x.value",
   "label": "Escala X",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "min": 1,
    "max": 500,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "targetParams[0].data.y.value",
   "label": "Escala Y",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "min": 1,
    "max": 500,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "targetParams[0].data.z.value",
   "label": "Escala 3D (Z)",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "min": 1,
    "max": 500,
    "step": 1,
    "decimals": 0
   }
  }
 ],
 "Sprite": [
  {
   "id": "targetParams[0].data.options.sprite.path",
   "label": "Animación",
   "type": "Dropdown",
   "values": {
    "selected": "app:visualizations/sparkle.apng",
    "options": [
     {
      "id": "app:visualizations/sparkle.apng",
      "label": "Destello",
      "value": "app:visualizations/sparkle.apng"
     },
     {
      "id": "app:visualizations/sparkle-2.apng",
      "label": "Destello 2",
      "value": "app:visualizations/sparkle-2.apng"
     },
     {
      "id": "app:visualizations/paintbrush.apng",
      "label": "Pincel",
      "value": "app:visualizations/paintbrush.apng"
     },
     {
      "id": "app:visualizations/circle.apng",
      "label": "Círculo",
      "value": "app:visualizations/circle.apng"
     },
     {
      "id": "app:visualizations/circle-2.apng",
      "label": "Círculo 2",
      "value": "app:visualizations/circle-2.apng"
     },
     {
      "id": "app:visualizations/explosion.apng",
      "label": "Explosión",
      "value": "app:visualizations/explosion.apng"
     },
     {
      "id": "app:visualizations/explosion-2.apng",
      "label": "Explosión 2",
      "value": "app:visualizations/explosion-2.apng"
     },
     {
      "id": "app:visualizations/explosion-3.apng",
      "label": "Explosión 3",
      "value": "app:visualizations/explosion-3.apng"
     },
     {
      "id": "app:visualizations/magic-2.apng",
      "label": "Magia 2",
      "value": "app:visualizations/magic-2.apng"
     },
     {
      "id": "app:visualizations/shape.apng",
      "label": "Forma",
      "value": "app:visualizations/shape.apng"
     },
     {
      "id": "app:visualizations/shape-2.apng",
      "label": "Forma 2",
      "value": "app:visualizations/shape-2.apng"
     }
    ]
   }
  },
  {
   "id": "targetParams[0].data.options.color.color",
   "label": "Color",
   "type": "Color",
   "values": {
    "color": "#ffffff"
   }
  },
  {
   "id": "targetParams[0].data.options.sizeAll.value",
   "label": "Tamaño",
   "type": "Slider",
   "values": {
    "unit": "Percentage",
    "value": 1,
    "min": 1,
    "max": 200,
    "step": 1,
    "decimals": 0
   }
  },
  {
   "id": "targetParams[0].data.options.orientation",
   "label": "Orientación",
   "type": "Dropdown",
   "values": {
    "selected": "billboard",
    "options": [
     {
      "id": "billboard",
      "label": "2D"
     },
     {
      "id": "perspective",
      "label": "3D"
     }
    ]
   }
  }
 ]
};
