# GoldTrendBot

An Expert Advisor (trading bot) for gold on MetaTrader 5. It is separate from the quiz site.

**No profit is promised.** It has not been tested on real gold prices. Backtest it, then run it on a demo account before you consider real money. Leveraged gold trading can lose money quickly.

## What it does

- **Buys** when a 1-hour bar closes above the high of the previous 20 bars and above the 200-bar moving average.
- **Sells** on the opposite.
- Sets a stop loss on every trade at 2 x ATR (a measure of recent price movement), then trails it at 3 x ATR.
- Holds one trade at a time. It never uses martingale, grids or averaging down.

## Safety limits

| Limit | Default |
|---|---|
| Risk per trade | 1% of equity |
| Stop for the day | after a 3% loss |
| Stop completely | after a 15% fall from the account's peak |
| New trades | 08:00 to 20:00 broker server time |
| Weekend | closes everything on Friday from 21:00 server time |
| Real accounts | refused until you change a setting |

A price gap or slippage can make a loss larger than these limits. The bot doesn't check for news. The account limits use total equity, so your own trades and any withdrawals count towards them.

## Install

You need MetaTrader 5 on a Windows or Mac computer, or a VPS. The phone app can't run bots.

1. In MetaTrader 5, open **File > Open Data Folder**, then `MQL5`, then `Experts`.
2. Copy `GoldTrendBot.mq5` into that folder.
3. Double-click it to open MetaEditor and press **F7**. It should report 0 errors.
4. Back in MetaTrader, right-click **Expert Advisors** in the Navigator and choose **Refresh**.

## Backtest first

1. Press **Ctrl+R** to open the Strategy Tester and choose `GoldTrendBot`.
2. Pick your broker's gold symbol (such as `XAUUSD` or `GOLD`), **H1**, and at least 3 years.
3. Set modelling to **Every tick based on real ticks** and the deposit to the amount you would really use.
4. Look at profit factor, maximum drawdown and number of trades. Under about 100 trades tells you little.
5. If you change settings, check them on a period you didn't use for tuning.

## Run it on a demo

1. Log in to a demo account and open a gold chart.
2. Drag `GoldTrendBot` onto the chart and tick **Allow Algo Trading**.
3. Turn on the **Algo Trading** button in the toolbar.
4. Keep the computer and MetaTrader running. Messages appear in the **Experts** tab.

## If it doesn't trade

Several quiet days are normal. The **Experts** tab gives the reason for most skipped signals:

- **"the smallest lot risks..."** The account is too small for the risk setting. With a typical 100 oz contract, 0.01 lot loses $1 for each $1 gold moves. A $40 stop therefore risks $40, which is 1% of $4,000. Use a larger demo balance or a cent account; raising the risk makes losses bigger.
- **"spread is..."** The spread was above the $0.80 limit. Compare it with your broker's normal spread.

## Reset after the 15% stop

First work out why it lost. Then remove the bot from the chart, press **F3**, delete the entries starting with `GTB_`, and attach it again.
