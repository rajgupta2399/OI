"use client";

import { useState, useEffect } from 'react';

interface NiftySentimentData {
  sentiment: number;
  timestamp: number;
  bullish: boolean;
  bearish: boolean;
  neutral: boolean;
}

interface StockData {
  [symbol: string]: {
    symbol: string;
    ltp: number;
    change: number;
    changePercent: number;
    volume: number;
    timestamp: number;
  };
}

export default function NiftyPowerGauge() {
  const [sentiment, setSentiment] = useState<NiftySentimentData | null>(null);
  const [stocks, setStocks] = useState<StockData>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [sentimentRes, stocksRes] = await Promise.all([
          fetch('http://localhost:5000/api/nifty-sentiment'),
          fetch('http://localhost:5000/api/nifty-stocks')
        ]);

        const sentimentData = await sentimentRes.json();
        const stocksData = await stocksRes.json();

        setSentiment(sentimentData);
        setStocks(stocksData.stocks);
      } catch (error) {
        console.error('Error fetching Nifty data:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, []);

  if (loading) {
    return (
      <div className="w-full p-6 border rounded-lg bg-white shadow-sm">
        <h2 className="text-lg font-semibold mb-4">Nifty Power Gauge</h2>
        <div className="h-32 flex items-center justify-center text-gray-500">Loading...</div>
      </div>
    );
  }

  if (!sentiment) {
    return (
      <div className="w-full p-6 border rounded-lg bg-white shadow-sm">
        <h2 className="text-lg font-semibold mb-4">Nifty Power Gauge</h2>
        <div className="h-32 flex items-center justify-center text-red-500">Error loading data</div>
      </div>
    );
  }

  const stockArray = Object.values(stocks);
  const gainers = stockArray.sort((a, b) => b.changePercent - a.changePercent).slice(0, 5);
  const losers = stockArray.sort((a, b) => a.changePercent - b.changePercent).slice(0, 5);

  const getSentimentColor = (score: number) => {
    if (score > 20) return 'text-green-600 bg-green-100';
    if (score < -20) return 'text-red-600 bg-red-100';
    return 'text-yellow-600 bg-yellow-100';
  };

  const getSentimentText = (score: number) => {
    if (score > 20) return 'Bullish';
    if (score < -20) return 'Bearish';
    return 'Neutral';
  };

  return (
    <div className="w-full p-6 border rounded-lg bg-white shadow-sm">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-lg font-semibold">Nifty Power Gauge</h2>
        <span className={`px-3 py-1 rounded-full text-sm font-medium ${getSentimentColor(sentiment.sentiment)}`}>
          {getSentimentText(sentiment.sentiment)}
        </span>
      </div>

      <div className="mb-8">
        <div className="relative h-6 bg-gray-100 rounded-full overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-red-500 via-yellow-500 to-green-500" />
          <div
            className="absolute top-0 w-1 h-full bg-black border-2 border-white"
            style={{ left: `${50 + sentiment.sentiment / 2}%` }}
          />
        </div>
        <div className="flex justify-between text-xs text-gray-500 mt-1">
          <span>-100</span>
          <span>0</span>
          <span>+100</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <h4 className="font-semibold text-green-600 mb-2 text-sm">Top Gainers</h4>
          <div className="space-y-1">
            {gainers.map((stock, index) => (
              <div key={index} className="flex justify-between text-xs">
                <span className="font-medium truncate">{stock.symbol.split('-')[0].replace('NSE:', '')}</span>
                <span className="text-green-600">+{stock.changePercent.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h4 className="font-semibold text-red-600 mb-2 text-sm">Top Losers</h4>
          <div className="space-y-1">
            {losers.map((stock, index) => (
              <div key={index} className="flex justify-between text-xs">
                <span className="font-medium truncate">{stock.symbol.split('-')[0].replace('NSE:', '')}</span>
                <span className="text-red-600">{stock.changePercent.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}