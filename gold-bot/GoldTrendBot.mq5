//+------------------------------------------------------------------+
//| GoldTrendBot.mq5 - trend breakout Expert Advisor for gold        |
//|                                                                  |
//| Entry: a bar closes beyond the high/low of the previous N bars,  |
//|        in the direction of the long moving average.              |
//| Exit:  ATR stop loss that trails behind the price.               |
//| One position at a time. No martingale, no grid, no averaging.    |
//+------------------------------------------------------------------+
#property copyright "GoldTrendBot"
#property version   "1.00"
#property description "Trend breakout bot for gold with fixed-percentage risk."

#include <Trade/Trade.mqh>

input group "Safety"
input bool   InpAllowRealAccount = false;  // Allow trading on a REAL money account
input double InpRiskPercent      = 1.0;    // Risk per trade, % of equity
input double InpMaxLots          = 1.0;    // Never open more than this many lots
input double InpDailyLossPercent = 3.0;    // Stop for the day after losing this %
input double InpMaxDrawdownPct   = 15.0;   // Stop completely after falling this % from the peak
input double InpMaxSpread        = 0.80;   // Skip entries if spread is wider than this ($)

input group "Strategy"
input ENUM_TIMEFRAMES InpTimeframe = PERIOD_H1; // Timeframe the bot trades
input int    InpBreakoutBars     = 20;     // Breakout lookback, bars
input int    InpTrendPeriod      = 200;    // Trend moving average, bars
input int    InpAtrPeriod        = 14;     // ATR period, bars
input double InpStopAtr          = 2.0;    // Initial stop, x ATR
input double InpTrailAtr         = 3.0;    // Trailing stop, x ATR
input double InpTakeProfitR      = 0.0;    // Take profit, x initial risk (0 = trail only)

input group "Trading hours (broker server time)"
input int    InpStartHour        = 8;      // First hour for new trades
input int    InpEndHour          = 20;     // No new trades from this hour
input int    InpFridayCloseHour  = 21;     // Close everything on Friday from this hour

input group "Other"
input long   InpMagic            = 20260117; // ID that marks this bot's trades

CTrade   trade;
int      g_ema = INVALID_HANDLE;
int      g_atr = INVALID_HANDLE;
datetime g_lastBar = 0;
datetime g_lastCloseTry = 0;
bool     g_drawdownLogged = false;
string   g_key;

//+------------------------------------------------------------------+
int OnInit()
  {
   string sym = _Symbol;
   StringToUpper(sym);
   if(StringFind(sym, "XAU") < 0 && StringFind(sym, "GOLD") < 0)
     {
      Alert("GoldTrendBot: put this on a gold chart (XAUUSD or GOLD), not ", _Symbol);
      return INIT_FAILED;
     }

   bool testing = (MQLInfoInteger(MQL_TESTER) != 0);
   if(!testing && !InpAllowRealAccount &&
      AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_REAL)
     {
      Alert("GoldTrendBot: this is a REAL account. Use a demo, or set 'Allow trading on a REAL money account' to true.");
      return INIT_FAILED;
     }

   if(InpRiskPercent <= 0 || InpRiskPercent > 5 || InpMaxLots <= 0 ||
      InpDailyLossPercent <= 0 || InpDailyLossPercent >= 100 ||
      InpMaxDrawdownPct <= 0 || InpMaxDrawdownPct >= 100 || InpMaxSpread <= 0 ||
      InpBreakoutBars < 2 || InpTrendPeriod < 2 || InpAtrPeriod < 2 ||
      InpStopAtr <= 0 || InpTrailAtr <= 0 || InpTakeProfitR < 0 ||
      InpStartHour < 0 || InpStartHour > 23 || InpEndHour < 1 || InpEndHour > 24 ||
      InpStartHour >= InpEndHour ||
      InpFridayCloseHour < 1 || InpFridayCloseHour > 24)
     {
      Alert("GoldTrendBot: a setting is out of range. Risk per trade must be above 0 and at most 5%.");
      return INIT_PARAMETERS_INCORRECT;
     }

   g_ema = iMA(_Symbol, InpTimeframe, InpTrendPeriod, 0, MODE_EMA, PRICE_CLOSE);
   g_atr = iATR(_Symbol, InpTimeframe, InpAtrPeriod);
   if(g_ema == INVALID_HANDLE || g_atr == INVALID_HANDLE)
     {
      Print("Could not create indicators, error ", GetLastError());
      return INIT_FAILED;
     }

   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);

   // Kept in terminal global variables so limits survive a restart.
   g_key = "GTB_" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "_" +
           IntegerToString(InpMagic) + "_";
   if(testing)
      GlobalVariablesDeleteAll(g_key);

   // Wait for the next bar rather than trading in the middle of this one.
   g_lastBar = iTime(_Symbol, InpTimeframe, 0);
   g_lastCloseTry = 0;
   g_drawdownLogged = false;
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(g_ema != INVALID_HANDLE)
      IndicatorRelease(g_ema);
   if(g_atr != INVALID_HANDLE)
      IndicatorRelease(g_atr);
  }

//+------------------------------------------------------------------+
void OnTick()
  {
   MqlDateTime now;
   TimeToStruct(TimeCurrent(), now);

   if(LossLimitHit() || (now.day_of_week == 5 && now.hour >= InpFridayCloseHour))
     {
      CloseOwnPosition();
      return;
     }

   // Everything below runs once per bar, on completed bars only.
   datetime bar = iTime(_Symbol, InpTimeframe, 0);
   if(bar == 0 || bar == g_lastBar)
      return;

   double ema[], atr[];
   MqlRates bars[];
   int need = InpBreakoutBars + 1;
   if(BarsCalculated(g_ema) <= InpTrendPeriod ||
      CopyBuffer(g_ema, 0, 1, 1, ema) != 1 ||
      CopyBuffer(g_atr, 0, 1, 1, atr) != 1 ||
      CopyRates(_Symbol, InpTimeframe, 1, need, bars) != need ||
      atr[0] <= 0)
      return;                       // history still loading, retry next tick
   g_lastBar = bar;

   if(SelectOwnPosition())
     {
      TrailStop(atr[0]);
      return;
     }

   if(now.hour < InpStartHour || now.hour >= InpEndHour)
      return;

   // bars[] is oldest first: the last element is the bar that just closed.
   double highest = bars[0].high;
   double lowest  = bars[0].low;
   for(int i = 1; i < InpBreakoutBars; i++)
     {
      highest = MathMax(highest, bars[i].high);
      lowest  = MathMin(lowest, bars[i].low);
     }
   double close = bars[InpBreakoutBars].close;

   if(close > highest && close > ema[0])
      OpenTrade(ORDER_TYPE_BUY, atr[0]);
   else if(close < lowest && close < ema[0])
      OpenTrade(ORDER_TYPE_SELL, atr[0]);
  }

//+------------------------------------------------------------------+
//| True while the daily or overall loss limit blocks trading        |
//+------------------------------------------------------------------+
bool LossLimitHit()
  {
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double today  = (double)(TimeCurrent() / 86400);

   string kDay = g_key + "day", kStart = g_key + "start";
   string kHalt = g_key + "halt", kPeak = g_key + "peak";

   if(!GlobalVariableCheck(kDay) || GlobalVariableGet(kDay) != today)
     {
      GlobalVariableSet(kDay, today);
      GlobalVariableSet(kStart, equity);
     }
   if(!GlobalVariableCheck(kPeak) || equity > GlobalVariableGet(kPeak))
      GlobalVariableSet(kPeak, equity);

   if(equity <= GlobalVariableGet(kPeak) * (1.0 - InpMaxDrawdownPct / 100.0))
     {
      if(!g_drawdownLogged)
         Alert("GoldTrendBot: maximum drawdown reached. Trading stopped. See the README to reset.");
      g_drawdownLogged = true;
      return true;
     }

   if(GlobalVariableCheck(kHalt) && GlobalVariableGet(kHalt) == today)
      return true;
   if(equity <= GlobalVariableGet(kStart) * (1.0 - InpDailyLossPercent / 100.0))
     {
      GlobalVariableSet(kHalt, today);
      Print("Daily loss limit reached. No more trades today.");
      return true;
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Selects this bot's position on this symbol, if there is one      |
//+------------------------------------------------------------------+
bool SelectOwnPosition()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol &&
         PositionGetInteger(POSITION_MAGIC) == InpMagic)
         return true;
     }
   return false;
  }

//+------------------------------------------------------------------+
void CloseOwnPosition()
  {
   if(!SelectOwnPosition() || TimeCurrent() - g_lastCloseTry < 5)
      return;
   g_lastCloseTry = TimeCurrent();
   if(!trade.PositionClose((ulong)PositionGetInteger(POSITION_TICKET)) || !Accepted())
      Print("Close failed, will retry: ", trade.ResultRetcodeDescription());
  }

//+------------------------------------------------------------------+
//| Moves the stop towards the price, never away from it             |
//+------------------------------------------------------------------+
void TrailStop(const double atr)
  {
   ulong  ticket = (ulong)PositionGetInteger(POSITION_TICKET);
   double sl     = PositionGetDouble(POSITION_SL);
   double tp     = PositionGetDouble(POSITION_TP);
   double newSl  = 0;

   if(PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)
     {
      newSl = RoundPrice(SymbolInfoDouble(_Symbol, SYMBOL_BID) - InpTrailAtr * atr);
      if(sl > 0 && newSl < sl + _Point)
         return;
     }
   else
     {
      newSl = RoundPrice(SymbolInfoDouble(_Symbol, SYMBOL_ASK) + InpTrailAtr * atr);
      if(sl > 0 && newSl > sl - _Point)
         return;
     }

   if(!trade.PositionModify(ticket, newSl, tp) || !Accepted())
      Print("Could not move stop: ", trade.ResultRetcodeDescription());
  }

//+------------------------------------------------------------------+
void OpenTrade(const ENUM_ORDER_TYPE type, const double atr)
  {
   // On a netting account our order would merge with someone else's trade.
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING &&
      PositionSelect(_Symbol))
     {
      Print("Signal skipped: another position is already open on ", _Symbol);
      return;
     }

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(ask <= 0 || bid <= 0)
      return;
   if(ask - bid > InpMaxSpread)
     {
      Print("Signal skipped: spread is ", DoubleToString(ask - bid, 2));
      return;
     }

   bool   buy   = (type == ORDER_TYPE_BUY);
   double entry = buy ? ask : bid;
   double dist  = InpStopAtr * atr;
   double minDist = (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(dist <= minDist + (ask - bid))
     {
      Print("Signal skipped: stop would be closer than the broker allows");
      return;
     }
   double sl = RoundPrice(buy ? entry - dist : entry + dist);
   double tp = 0;
   if(InpTakeProfitR > 0)
      tp = RoundPrice(buy ? entry + dist * InpTakeProfitR : entry - dist * InpTakeProfitR);

   double lots = LotsForRisk(type, entry, sl);
   if(lots <= 0)
      return;

   bool sent = buy ? trade.Buy(lots, _Symbol, 0, sl, tp, "GoldTrendBot")
                   : trade.Sell(lots, _Symbol, 0, sl, tp, "GoldTrendBot");
   if(!sent || !Accepted())
      Print("Order rejected: ", trade.ResultRetcodeDescription());
  }

//+------------------------------------------------------------------+
//| Lot size that loses InpRiskPercent of equity at the stop.        |
//| Returns 0 when even the smallest lot would risk too much.        |
//+------------------------------------------------------------------+
double LotsForRisk(const ENUM_ORDER_TYPE type, const double entry, const double sl)
  {
   double result = 0;
   if(!OrderCalcProfit(type, _Symbol, 1.0, entry, sl, result) || result >= 0)
     {
      Print("Could not calculate risk, error ", GetLastError());
      return 0;
     }
   double lossPerLot = -result;
   double money  = AccountInfoDouble(ACCOUNT_EQUITY) * InpRiskPercent / 100.0;
   double minLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double step   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if(step <= 0)
      return 0;

   double lots = MathMin(money / lossPerLot, MathMin(maxLot, InpMaxLots));
   lots = NormalizeDouble(MathFloor(lots / step + 1e-9) * step, 8);
   if(lots < minLot)
     {
      Print("Signal skipped: the smallest lot risks ", DoubleToString(lossPerLot * minLot, 2),
            " but your limit is ", DoubleToString(money, 2), " ",
            AccountInfoString(ACCOUNT_CURRENCY));
      return 0;
     }

   double margin = 0;
   if(!OrderCalcMargin(type, _Symbol, lots, entry, margin) ||
      margin > AccountInfoDouble(ACCOUNT_MARGIN_FREE))
     {
      Print("Signal skipped: not enough free margin for ", DoubleToString(lots, 2), " lots");
      return 0;
     }
   return lots;
  }

//+------------------------------------------------------------------+
//| CTrade returns true once a request is sent; this checks the reply|
//+------------------------------------------------------------------+
bool Accepted()
  {
   uint code = trade.ResultRetcode();
   return code == TRADE_RETCODE_DONE || code == TRADE_RETCODE_DONE_PARTIAL ||
          code == TRADE_RETCODE_PLACED;
  }

//+------------------------------------------------------------------+
double RoundPrice(const double price)
  {
   double tick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tick <= 0)
      tick = _Point;
   return NormalizeDouble(MathRound(price / tick) * tick, _Digits);
  }
//+------------------------------------------------------------------+
