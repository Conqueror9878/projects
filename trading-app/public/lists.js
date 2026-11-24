// Ready-made symbol lists shown in the "Lists" tab.
const c = (symbol, label) => ({ market: "crypto", symbol, label });
const s = (symbol, label) => ({ market: "stock", symbol, label });
const f = (symbol, label) => ({ market: "forex", symbol, label });

export const LISTS = [
  { id: "crypto", name: "Top crypto", items: [
    c("BTC-USD", "Bitcoin"), c("ETH-USD", "Ether"), c("SOL-USD", "Solana"), c("XRP-USD", "XRP"),
    c("DOGE-USD", "Dogecoin"), c("ADA-USD", "Cardano"), c("AVAX-USD", "Avalanche"), c("LINK-USD", "Chainlink"),
    c("LTC-USD", "Litecoin"), c("DOT-USD", "Polkadot"), c("SHIB-USD", "Shiba Inu"), c("SUI-USD", "Sui"),
  ] },
  { id: "tech", name: "Big tech", items: [
    s("AAPL", "Apple"), s("MSFT", "Microsoft"), s("NVDA", "NVIDIA"), s("GOOGL", "Alphabet"), s("AMZN", "Amazon"),
    s("META", "Meta"), s("TSLA", "Tesla"), s("AMD", "AMD"), s("NFLX", "Netflix"), s("AVGO", "Broadcom"), s("ORCL", "Oracle"),
  ] },
  { id: "etf", name: "ETFs & indices", items: [
    s("SPY", "S&P 500 ETF"), s("QQQ", "Nasdaq-100 ETF"), s("DIA", "Dow Jones ETF"), s("IWM", "Russell 2000 ETF"),
    s("VTI", "Total Market ETF"), s("^GSPC", "S&P 500 index"), s("^IXIC", "Nasdaq Composite"), s("^DJI", "Dow Jones index"),
    s("^VIX", "Volatility index"),
  ] },
  { id: "fx", name: "Forex majors", items: [
    f("EURUSD=X", "Euro / Dollar"), f("GBPUSD=X", "Pound / Dollar"), f("USDJPY=X", "Dollar / Yen"),
    f("USDCHF=X", "Dollar / Franc"), f("AUDUSD=X", "Aussie / Dollar"), f("USDCAD=X", "Dollar / Loonie"),
    f("NZDUSD=X", "Kiwi / Dollar"), f("EURGBP=X", "Euro / Pound"), f("EURJPY=X", "Euro / Yen"), f("GBPJPY=X", "Pound / Yen"),
  ] },
  { id: "cmd", name: "Commodities", items: [
    s("GC=F", "Gold"), s("SI=F", "Silver"), s("CL=F", "Crude oil"), s("NG=F", "Natural gas"), s("HG=F", "Copper"),
  ] },
];
