package nl.vdzon.budget.bank

import java.math.BigDecimal
import java.math.RoundingMode
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Random

/**
 * Verzonnen maar herkenbaar huishoudboekje, voor lokaal ontwikkelen, tests en previews zonder
 * bankkoppeling. De omschrijvingen volgen de opmaak van ABN AMRO, zodat het herkennen van
 * tegenpartijen op dezelfde soort tekst draait als in het echt. Steeds dezelfde uitkomst per dag.
 */
class DemoBankGateway(private val today: () -> LocalDate = { LocalDate.now() }) : BankGateway {
    override val demo = true

    private val prive = BankAccountRow("demo-prive", "NL01DEMO0000000001", "R. Voorbeeld", BigDecimal("1843.27"), null)
    private val samen = BankAccountRow("demo-samen", "NL02DEMO0000000002", "R. Voorbeeld en/of K. Voorbeeld", BigDecimal("3211.90"), null)
    private val spaar = BankAccountRow("demo-spaar", "NL03DEMO0000000003", "Spaarrekening", BigDecimal("18250.00"), null)

    override fun snapshot(from: LocalDate?): BankSnapshot {
        val end = today()
        val start = end.minusMonths(14).withDayOfMonth(1)
        val rows = mutableListOf<BankTxnRow>()
        var random = Random(0)
        var counter = 0
        var monthKey = ""
        val cardDate = DateTimeFormatter.ofPattern("dd.MM.yy")

        fun add(account: BankAccountRow, date: LocalDate, amount: Double, counterparty: String, iban: String, description: String, hint: String = "") {
            // Het volgnummer loopt ook door voor boekingen in de toekomst, zodat een boeking elke dag hetzelfde id houdt.
            val id = sha("demo:$monthKey:${counter++}")
            if (date.isAfter(end) || date.isBefore(start)) return
            rows += BankTxnRow(id, account.id, date, BigDecimal(amount).setScale(2, RoundingMode.HALF_UP), counterparty, iban, description,
                hint, if (hint.isBlank()) "" else "RULE")
        }
        fun ref() = (1..6).map { "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[random.nextInt(34)] }.joinToString("")
        fun iban(seed: String) = "NL" + (10 + Math.floorMod(seed.hashCode(), 89)) + "INGB" + Math.floorMod(seed.hashCode().toLong() * 7919, 9_999_999_999L).toString().padStart(10, '0')
        fun card(account: BankAccountRow, date: LocalDate, amount: Double, name: String, city: String, hint: String = "", pay: String = "Betaalpas") =
            add(account, date, -amount, name, "", "BEA, $pay $name,PAS352 NR:${ref()}, ${date.format(cardDate)}/${10 + random.nextInt(10)}.${10 + random.nextInt(49)} $city", hint)
        fun incasso(account: BankAccountRow, date: LocalDate, amount: Double, name: String, purpose: String, hint: String = "") =
            add(account, date, -amount, name, iban(name), "SEPA Incasso algemeen doorlopend Incassant: NL${10 + random.nextInt(80)}ZZZ${100000000 + random.nextInt(800000000)}0000 Naam: $name Machtiging: ${100000 + random.nextInt(900000)} Omschrijving: $purpose IBAN: ${iban(name)} Kenmerk: ${1000000 + random.nextInt(9000000)}", hint)
        fun ideal(account: BankAccountRow, date: LocalDate, amount: Double, name: String, purpose: String, hint: String = "") =
            add(account, date, -amount, name, iban(name), "SEPA iDEAL IBAN: ${iban(name)} BIC: ABNANL2A Naam: $name Omschrijving: $purpose Kenmerk: ${date.format(DateTimeFormatter.ofPattern("dd-MM-yyyy"))} ${1000000000L + random.nextInt(900000000)}", hint)
        fun transfer(account: BankAccountRow, date: LocalDate, amount: Double, name: String, toIban: String, purpose: String, hint: String = "") =
            add(account, date, amount, name, toIban, "SEPA Overboeking IBAN: $toIban BIC: INGBNL2A Naam: $name Omschrijving: $purpose", hint)
        fun around(value: Double, spread: Double) = value * (1 - spread + random.nextDouble() * 2 * spread)

        val supermarkets = listOf("Albert Heijn 1522" to 46.0, "Jumbo Voorbeeldstad" to 52.0, "Lidl 284 Voorbeeldstad" to 31.0, "AH to go Station" to 7.5, "DekaMarkt" to 38.0)
        val fresh = listOf("CCV*Bakkerij De Korenaar" to 9.5, "Slagerij Van Dam" to 24.0, "Groenteboer 't Hoekje" to 14.0, "Kaashandel Remmers" to 17.0)
        val eatingOut = listOf("Restaurant De Zeemeeuw" to 86.0, "Grand Cafe Laurentz" to 42.0, "SumUp *IJssalon Venezia" to 11.0, "Thuisbezorgd.nl" to 34.0, "McDonalds Voorbeeldstad" to 16.0, "Beachclub Sunsea" to 58.0, "Koffie-Dik" to 9.0)
        val shops = listOf("bol.com" to 39.0, "Coolblue B.V." to 129.0, "HEMA EV282" to 23.0, "Action 1193" to 18.0, "Amazon Payments Europe S.C.A." to 27.0)
        val clothing = listOf("Zalando Payments GmbH" to 79.0, "H&M Voorbeeldstad" to 44.0, "CCV*Desigual" to 95.0, "Van Haren 0431" to 59.0)
        val diy = listOf("Gamma Voorbeeldstad" to 47.0, "Hornbach Bouwmarkt" to 112.0, "Intratuin" to 36.0, "Welkoop" to 28.0)
        val leisure = listOf("Pathe Voorbeeldstad" to 27.0, "Stichting Museumkaart" to 75.0, "Decathlon" to 54.0, "Kiteshop Wijk aan Zee" to 140.0, "Ticketmaster NL" to 98.0)
        val friends = listOf("J. de Vries", "M. Bakker", "S. Jansen", "T. van Dijk")

        var month = start
        while (!month.isAfter(end)) {
            val length = month.lengthOfMonth()
            monthKey = month.toString().take(7)
            random = Random(month.year * 100L + month.monthValue)
            counter = 0
            fun day(d: Int) = month.withDayOfMonth(minOf(d, length))
            // Inkomen en vaste lasten.
            add(prive, day(24), around(3420.0, 0.0), "Voorbeeld Software B.V.", iban("werkgever"), "SEPA Overboeking IBAN: ${iban("werkgever")} BIC: RABONL2U Naam: Voorbeeld Software B.V. Omschrijving: Salaris ${month.month.value}-${month.year}")
            add(samen, day(25), around(2180.0, 0.0), "Stichting Zorggroep Kennemerland", iban("werkgever2"), "SEPA Overboeking IBAN: ${iban("werkgever2")} BIC: INGBNL2A Naam: Stichting Zorggroep Kennemerland Omschrijving: SALARIS PERIODE ${month.month.value}")
            transfer(prive, day(26), -1600.0, "R. Voorbeeld en/of K. Voorbeeld", samen.iban, "Maandelijkse bijdrage")
            transfer(samen, day(26), 1600.0, "R. Voorbeeld", prive.iban, "Maandelijkse bijdrage")
            transfer(samen, day(27), -400.0, "Spaarrekening", spaar.iban, "Sparen")
            transfer(spaar, day(27), 400.0, "R. Voorbeeld en/of K. Voorbeeld", samen.iban, "Sparen")
            incasso(samen, day(1), 1184.32, "Florius Hypotheken", "Hypotheekrente ${month.month.value}/${month.year} 0123456789", "HOUSING")
            incasso(samen, day(2), around(168.0, 0.0), "Vattenfall Klantenservice N.V.", "Termijnbedrag ${month.month.value}-${month.year} klantnr 1234567", "HOUSING")
            incasso(samen, day(3), 21.40, "PWN Waterleidingbedrijf Noord-Holland", "Drinkwater termijn", "HOUSING")
            incasso(samen, day(5), 312.75, "Zilveren Kruis Zorgverzekeringen NV", "Premie zorgverzekering 2 personen", "INSURANCE")
            incasso(samen, day(6), 64.18, "Centraal Beheer Schadeverzekering", "Woonpakket polis 12345678", "INSURANCE")
            incasso(prive, day(6), 58.90, "Centraal Beheer Schadeverzekering", "Autoverzekering 12-ABC-3", "INSURANCE")
            incasso(samen, day(8), 57.50, "KPN B.V.", "Internet en TV factuur ${700000 + random.nextInt(99999)}", "HOUSING")
            incasso(prive, day(9), 22.00, "Odido Netherlands B.V.", "Mobiel abonnement 06xxxx")
            incasso(samen, day(10), 15.99, "Netflix International B.V.", "Netflix abonnement")
            incasso(prive, day(11), 17.99, "Spotify AB", "Spotify Premium Family")
            incasso(prive, day(12), 29.99, "Basic-Fit Nederland B.V.", "Lidmaatschap", "EXTRA")
            incasso(samen, day(14), 12.50, "Stichting Cordaid", "Maandelijkse donatie", "CHARITY")
            incasso(samen, day(15), 14.75, "Nationale Postcode Loterij N.V.", "Lot 1 trekking ${month.month.value}", "EXTRA")
            add(prive, day(20), -3.70, "", "", "ABN AMRO Bank N.V. Uw Maandtariferingsnota BetaalGemak 3,70", "BANK_FEES")
            if (month.monthValue in 2..11) incasso(samen, day(28), 89.40, "Cocensus", "Gemeentelijke belastingen termijn ${month.monthValue - 1} van 10")
            if (month.monthValue % 3 == 1) incasso(prive, day(18), 132.0, "Belastingdienst", "Motorrijtuigenbelasting 12-ABC-3", "TRANSPORT")
            if (month.monthValue == 5) add(samen, day(16), 824.0, "Belastingdienst", iban("bd"), "SEPA Overboeking IBAN: ${iban("bd")} BIC: INGBNL2A Naam: Belastingdienst Omschrijving: Teruggaaf inkomstenbelasting ${month.year - 1}")
            incasso(prive, day(22), around(240.0, 0.45), "INT CARD SERVICES", "Creditcard afrekening", "CREDIT_CARD")

            // Dagelijkse uitgaven.
            for (d in 1..length) {
                val date = month.withDayOfMonth(d)
                if (random.nextDouble() < 0.52) supermarkets[random.nextInt(supermarkets.size)].let { (n, a) -> card(samen, date, around(a, 0.55), n, "VOORBEELDSTAD", "GROCERIES") }
                if (random.nextDouble() < 0.16) fresh[random.nextInt(fresh.size)].let { (n, a) -> card(samen, date, around(a, 0.4), n, "VOORBEELDSTAD", if (random.nextBoolean()) "GROCERIES" else "", "Google Pay") }
                if (random.nextDouble() < 0.13) eatingOut[random.nextInt(eatingOut.size)].let { (n, a) -> card(if (random.nextBoolean()) prive else samen, date, around(a, 0.45), n, "VOORBEELDSTAD", if (random.nextDouble() < 0.4) "EXTRA" else "", "Google Pay") }
                if (random.nextDouble() < 0.075) card(prive, date, around(68.0, 0.25), if (random.nextBoolean()) "Shell Voorbeeldstad" else "TinQ Rijksweg", "VOORBEELDSTAD", "TRANSPORT")
                if (random.nextDouble() < 0.06) card(prive, date, around(4.8, 0.6), listOf("Q-Park Centrum", "PARKEREN GEM. BERGEN", "ParkBee Amsterdam", "GEM BEVERWIJK PARK")[random.nextInt(4)], "AMSTERDAM", "TRANSPORT")
                if (random.nextDouble() < 0.07) shops[random.nextInt(shops.size)].let { (n, a) -> if (n.contains("bol") || n.contains("Coolblue") || n.contains("Amazon")) ideal(samen, date, around(a, 0.6), n, "${1000000000L + random.nextInt(900000000)} bestelling") else card(samen, date, around(a, 0.5), n, "VOORBEELDSTAD") }
                if (random.nextDouble() < 0.035) clothing[random.nextInt(clothing.size)].let { (n, a) -> if (n.contains("Zalando")) ideal(prive, date, around(a, 0.5), n, "Zalando order ${10000000 + random.nextInt(80000000)}", "CLOTHING") else card(prive, date, around(a, 0.4), n, "HAARLEM", "CLOTHING") }
                if (random.nextDouble() < 0.04) diy[random.nextInt(diy.size)].let { (n, a) -> card(samen, date, around(a, 0.6), n, "VOORBEELDSTAD", if (n == "Welkoop") "EXTRA" else "DIY") }
                if (random.nextDouble() < 0.03) leisure[random.nextInt(leisure.size)].let { (n, a) -> card(prive, date, around(a, 0.4), n, "VOORBEELDSTAD") }
                if (random.nextDouble() < 0.035) card(samen, date, around(13.0, 0.6), if (random.nextBoolean()) "Kruidvat 7265" else "Etos 3312", "VOORBEELDSTAD")
                if (random.nextDouble() < 0.012) card(samen, date, around(24.0, 0.5), "Apotheek De Maere", "VOORBEELDSTAD", "HEALTH")
                if (random.nextDouble() < 0.02) card(prive, date, around(31.0, 0.2), "SumUp *Kapsalon Knip", "VOORBEELDSTAD")
                if (random.nextDouble() < 0.03) friends[random.nextInt(friends.size)].let { friend ->
                    val reason = listOf("Etentje zaterdag", "Cadeau Marieke", "Kaartjes concert", "Borrel", "Boodschappen weekendje weg")[random.nextInt(5)]
                    ideal(prive, date, around(22.0, 0.7), "$friend via Tikkie", "${100000 + random.nextInt(900000)} $reason ${iban(friend)}")
                }
                if (random.nextDouble() < 0.012) friends[random.nextInt(friends.size)].let { friend ->
                    add(prive, date, around(18.0, 0.6), friend, iban(friend), "SEPA Overboeking IBAN: ${iban(friend)} BIC: RABONL2U Naam: $friend Omschrijving: Terugbetaling etentje")
                }
                if (random.nextDouble() < 0.01) add(prive, date, -listOf(20.0, 50.0, 70.0)[random.nextInt(3)], "", "", "GEA, Betaalpas Geldmaat Dorpsstraat,PAS352 NR:${ref()}, ${date.format(cardDate)}/14.02 VOORBEELDSTAD")
                if (random.nextDouble() < 0.008) ideal(samen, date, around(45.0, 0.5), "Stichting Mollie Payments", "M${10000000 + random.nextInt(80000000)} ${1000000000L + random.nextInt(900000000)} Bestelling ${1000 + random.nextInt(9000)} Kaasboerderij Zeilzicht")
                if (random.nextDouble() < 0.006) add(samen, date, around(35.0, 0.4), "Zalando Payments GmbH", iban("Zalando Payments GmbH"), "SEPA Overboeking IBAN: ${iban("Zalando Payments GmbH")} BIC: DEUTDEFF Naam: Zalando Payments GmbH Omschrijving: Retour order ${10000000 + random.nextInt(80000000)}")
            }
            // Zomervakantie: een paar grote, eenmalige posten.
            if (month.monthValue == 3) ideal(samen, day(9), 1240.0, "Booking.com B.V.", "Reservering 4012345678 Appartement Pezid")
            if (month.monthValue == 7) {
                ideal(samen, day(3), 386.0, "Transavia Airlines C.V.", "Boeking XK4T9P vluchten")
                listOf("Billa dankt" to 64.0, "MPreis Fil. 123" to 48.0, "Gasthof Alpenblick" to 112.0, "Bergbahnen Mayrhofen" to 138.0, "SANEF AUTOROUTE" to 23.4).forEachIndexed { i, (n, a) ->
                    add(samen, day(14 + i), -a, n, "", "BEA,BETAALPAS $n ${day(14 + i).format(cardDate)}/12:34 MAYRHOFEN, LAND: AUT KAARTNUMMER:**0123", if (i < 2) "GROCERIES" else "")
                }
            }
            if (month.monthValue == 12) {
                ideal(samen, day(4), 189.0, "bol.com", "${1000000000L + random.nextInt(900000000)} bestelling sinterklaas")
                card(samen, day(20), 143.0, "Slagerij Van Dam", "VOORBEELDSTAD", "GROCERIES")
            }
            month = month.plusMonths(1)
        }
        val wanted = rows.filter { from == null || !it.date.isBefore(from) }.sortedWith(compareBy<BankTxnRow> { it.date }.thenBy { it.id })
        val now = Instant.now()
        return BankSnapshot(listOf(prive, samen, spaar).map { it.copy(balanceAt = now) }, listOf(prive.iban, samen.iban, spaar.iban), now,
            // De laatste pinbetaling is in de voorbeeldgegevens nog in behandeling.
            wanted.indexOfLast { it.description.startsWith("BEA") }.let { last -> wanted.mapIndexed { i, r -> if (i == last) r.copy(pending = true) else r } })
    }

    private fun sha(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
}
