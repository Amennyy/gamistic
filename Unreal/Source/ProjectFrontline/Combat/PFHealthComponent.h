// PROJECT FRONTLINE - server-authoritative health.
// Health never changes on a client; the server applies damage and replicates it.

#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "Core/PFTypes.h"
#include "PFHealthComponent.generated.h"

class AController;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_ThreeParams(FPFOnDeath, AActor*, Victim, AController*, Killer, EPFHitZone, Zone);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_ThreeParams(FPFOnHealthChanged, float, Health, float, MaxHealth, float, Delta);

UCLASS(ClassGroup = (Frontline), meta = (BlueprintSpawnableComponent))
class PROJECTFRONTLINE_API UPFHealthComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UPFHealthComponent();

	virtual void BeginPlay() override;
	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Health")
	float MaxHealth = 100.f;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Health")
	float SpawnProtectionSeconds = 2.5f;

	UPROPERTY(BlueprintAssignable, Category = "Health")
	FPFOnDeath OnDeath;

	UPROPERTY(BlueprintAssignable, Category = "Health")
	FPFOnHealthChanged OnHealthChanged;

	/** Server only. Returns true when this hit was lethal. */
	UFUNCTION(BlueprintCallable, Category = "Health")
	bool ApplyDamage(float Amount, EPFHitZone Zone, AController* Killer);

	/** Server only. Full heal + spawn protection. */
	UFUNCTION(BlueprintCallable, Category = "Health")
	void ResetHealth();

	/** Server only. Removes spawn protection early (e.g. after firing). */
	UFUNCTION(BlueprintCallable, Category = "Health")
	void ClearSpawnProtection();

	UFUNCTION(BlueprintPure, Category = "Health")
	float GetHealth() const { return Health; }

	UFUNCTION(BlueprintPure, Category = "Health")
	float GetHealthNormalized() const { return MaxHealth > 0.f ? FMath::Clamp(Health / MaxHealth, 0.f, 1.f) : 0.f; }

	UFUNCTION(BlueprintPure, Category = "Health")
	bool IsAlive() const { return !bDead; }

	UFUNCTION(BlueprintPure, Category = "Health")
	bool IsSpawnProtected() const;

protected:
	UFUNCTION()
	void OnRep_Health();

	UPROPERTY(ReplicatedUsing = OnRep_Health)
	float Health = 100.f;

	UPROPERTY(Replicated)
	bool bDead = false;

	/** Server world-seconds timestamp; replicates so the client can hide the marker. */
	UPROPERTY(Replicated)
	float SpawnProtectionEnd = 0.f;
};
