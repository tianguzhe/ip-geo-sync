let map;
let marker;
let iconsConfigured = false; 
function initMap() {
  map = L.map('map').setView([20, 0], 2);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri'
  }).addTo(map);
  marker = L.marker([0, 0], { opacity: 0 }).addTo(map);
}

window.addEventListener('message', event => {
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;
  const locationData = payload.location;
  const iconUrls = payload.iconUrls;

  if (!iconsConfigured && iconUrls) {
    delete L.Icon.Default.prototype._getIconUrl;
    L.Icon.Default.mergeOptions({
      iconRetinaUrl: iconUrls.iconRetinaUrl,
      iconUrl: iconUrls.iconUrl,
      shadowUrl: iconUrls.shadowUrl,
    });
    iconsConfigured = true;
  }
  
  if (map && marker && locationData && typeof locationData.latitude === 'number' && typeof locationData.longitude === 'number') {
    const latLng = [locationData.latitude, locationData.longitude];
    map.setView(latLng, 13, { animate: false });
    map.panBy([0, -40], { animate: false });
    marker.setLatLng(latLng);
    marker.setOpacity(1);

    const popupEl = document.createElement('div');
    const titleEl = document.createElement('b');
    titleEl.textContent = locationData.country || 'N/A';
    popupEl.appendChild(titleEl);
    popupEl.appendChild(document.createElement('br'));
    popupEl.appendChild(document.createTextNode(`纬度: ${locationData.latitude}`));
    popupEl.appendChild(document.createElement('br'));
    popupEl.appendChild(document.createTextNode(`经度: ${locationData.longitude}`));

    marker.bindPopup(popupEl, { autoPan: false }).openPopup();
  }
});

initMap();