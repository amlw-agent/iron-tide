package com.johntyler.irontide.engine

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import java.io.File

/** Local store of finished wars and saved HTML war reports (`ironTide.profile.json`). */
class ProfileStore(private val file: File) {
    @OptIn(ExperimentalCoroutinesApi::class)
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val _wars = MutableStateFlow<List<FinishedWar>>(emptyList())
    val wars: StateFlow<List<FinishedWar>> = _wars.asStateFlow()

    init {
        ioScope.launch {
            if (!file.exists()) return@launch
            val loaded = runCatching {
                EngineJson.decodeFromString<List<FinishedWar>>(file.readText())
            }.getOrDefault(emptyList())
            if (loaded.isEmpty()) return@launch
            var needsPersist = false
            var mergedSnapshot: List<FinishedWar> = emptyList()
            _wars.update { current ->
                if (current.isEmpty()) {
                    loaded
                } else {
                    val existingIds = current.mapTo(HashSet()) { it.id }
                    val merged = (current + loaded.filterNot { it.id in existingIds })
                        .mapIndexed { i, w -> if (i >= 20) w.copy(html = null) else w }
                    needsPersist = true
                    mergedSnapshot = merged
                    merged
                }
            }
            if (needsPersist) writeToDisk(mergedSnapshot)
        }
    }

    private fun writeToDisk(list: List<FinishedWar>) {
        runCatching {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(EngineJson.encodeToString(list))
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
        }
    }

    private fun saveAsync(list: List<FinishedWar>) {
        ioScope.launch { writeToDisk(list) }
    }

    fun add(war: FinishedWar) {
        var nextSnapshot: List<FinishedWar>? = null
        _wars.update { cur ->
            if (cur.any { it.id == war.id }) {
                cur
            } else {
                val next = (listOf(war) + cur).mapIndexed { i, w -> if (i >= 20) w.copy(html = null) else w }
                nextSnapshot = next
                next
            }
        }
        nextSnapshot?.let { saveAsync(it) }
    }

    fun war(id: String): FinishedWar? = _wars.value.firstOrNull { it.id == id }

    val recent: List<FinishedWar> get() = _wars.value.take(5)

    val total: Record3
        get() = Record3().apply { _wars.value.forEach { add(it.result) } }

    fun recordForTeam(team: String): Record3 =
        Record3().apply { _wars.value.filter { it.team == team }.forEach { add(it.result) } }

    fun recordForPower(power: String): Record3 =
        Record3().apply { _wars.value.filter { it.power == power }.forEach { add(it.result) } }

    fun close() {
        ioScope.cancel()
    }
}
