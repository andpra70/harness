#!/usr/bin/env python3
import requests
from bs4 import BeautifulSoup

def search_hotels(city, min_price=100):
    base_url = "https://www.booking.com"
    params = {"city": city, "checkin": "2025-06-15", "checkout": "2025-06-17"}
    response = requests.get(base_url, params=params)
    soup = BeautifulSoup(response.text, 'html.parser')
    hotels = []
    for room in soup.find_all('div', class='sirius-result-item'):
        price_str = room.select('.price-amount').text
        try:
            price = float(price_str.replace(',', ''))
        except:
            continue
        if price <= min_price:
            hotel_name = room.select('.hotel-name').text.strip()
            hotels.append({'name': hotel_name, 'price': price})
    return sorted(hotels, key=lambda x: x['price'])[:10]

if __name__ == '__main__':
    city = input('Inserisci la città: ').strip().lower()
    if city not in ['roma', 'milano', 'napoli', 'torino']:
        print('Città non supportata')
        exit(1)
    hotels = search_hotels(city, min_price=100)
    if hotels:
        print(f'\nHotel trovati a {city}:')
        for h in hotels:
            print(f"  {h['name']} - €{h['price']}")
    else:
        print('Nessun hotel trovato nei parametri richiesti.')